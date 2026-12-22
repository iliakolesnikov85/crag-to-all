# Crags-for-All

A web application for browsing climbing crags. Open it in a browser, or install it on a phone like a native app (it is a [progressive web app](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)).

The live site is **[roshkaclimb.ge](https://roshkaclimb.ge/)** — currently covering Roshka, Georgia.

You can look up sectors and routes, view topo photos with line overlays, check grades and descriptions, watch beta videos, use the map (including your location), and download PDF guides and GPX tracks. Before a trip with no signal, download a crag in the app so topos, routes, and the outdoor/topo map still work offline.

## Versions

Two major versions. Refer to a change as **v1** or **v2** when it belongs to one of them.

**v1** is `main`, and what [roshkaclimb.ge](https://roshkaclimb.ge/) runs in production. External crags only. Crag documents, images, GPX, PDF guides, and map tiles come from public Firebase Storage. There is no API and no database.

**v2** is this branch (`managed-crags`). It keeps external crags and adds explorer crags that can be authored in the app: Firebase Auth, MongoDB through `crag-api`, and an explorer admin UI. It runs locally, and a manual pre-prod rollout can deploy it. The live site is still v1.

The rest of this document describes **v2**. Crag documents and GPX come from `crag-api`. Images, map-tile packs, and PDF guides come from Firebase Storage.

## Architecture

```mermaid
flowchart LR
  subgraph firebase [Firebase]
    frontend["Frontend (React)"]
    api["API (Node.js)"]
    auth[Firebase Auth]
    storage["Firebase Storage (topo images, map tiles, MongoDB backups)"]
  end
  subgraph atlas [MongoDB Atlas]
    mongo[(MongoDB)]
  end
  subgraph github [GitHub]
    subgraph deployRepo ["crag-to-all repo"]
      deploy[deploy.yml]
    end
    subgraph pipelineRepo ["crag-to-all-pipeline repo"]
      extract["External topo extractor"]
    end
  end
  source["External topo source"] --> extract
  visitor[Visitor] --> frontend
  deploy -.-> frontend
  deploy -.-> api
  extract --> mongo
  extract --> storage
  frontend --> auth
  frontend --> api
  api --> auth
  api --> mongo
  api --> storage
  api --- roles["Anyone can read. Owner, admin, or superadmin can edit an explorer crag. Superadmin creates crags and sets roles. An external crag is read-only except its photos and members."]
```

The Frontend is [`crag-explorer`](crag-explorer/) on Firebase Hosting. The API is [`crag-api`](crag-api/) on Firebase App Hosting. The Frontend signs in with Firebase Auth. The API checks that ID token. The superadmin flag is a custom claim on the Auth user. Owner and admin are rows in MongoDB `crag_members`.

MongoDB Atlas is the hosted database for pre-prod and for the daily job. The cluster name is not in this repo. The database name is `crag-to-all`. A laptop uses MongoDB on `127.0.0.1` instead.

Firebase Storage holds topo images, map-tile packs, and private MongoDB backups under `backups/mongo/`. A backup can restore one crag or the whole database. See [Backups in `crag-api/README.md`](crag-api/README.md#backups).

`deploy.yml` in this repo is the manual pre-prod deploy. `data-update.yml` in the private `crag-to-all-pipeline` repo runs the external topo extractor (`crag-extract`) every day, and on demand. That job logs in to the external topo source, writes external crags to MongoDB, and uploads images, tile packs, and a JSON copy to Storage. The Frontend reads crag documents from the API, so it does not read that JSON copy. It also builds the PDF guide of each external crag. The job leaves explorer crags unchanged.

## Packages

| Path                                             | Role                                             |
| ------------------------------------------------ | ------------------------------------------------ |
| [`crag-explorer/`](crag-explorer/)                           | Vite + React explorer (Firebase Hosting) |
| [`crag-api/`](crag-api/)                                     | Local Express API (port 3010) + MongoDB documents |
| [`packages/shared-crag/`](packages/shared-crag/)             | Shared TypeScript types, geo, Bézier, and GPX helpers |
| [`packages/shared-firebase/`](packages/shared-firebase/)     | Firebase Admin SDK, Auth and Storage emulators, Storage rules, the MongoDB client and document types, and the PDF guide builder |
| [`cost-guard/`](cost-guard/)                                 | Cloud Function that disables billing for the project when costs or traffic spike |

Hosting is configured in [`firebase.json`](firebase.json). App Hosting for the API is configured in [`crag-api/apphosting.yaml`](crag-api/apphosting.yaml).

## Quick start

Requires **Node 24**, **Java 21+** on PATH for the Storage emulator, and MongoDB on `127.0.0.1:27017` (the Windows installer can run it as a service).

After a clone, install and build once:

```bash
npm run setup
```

That runs `npm ci` in `packages/shared-crag`, `packages/shared-firebase`, `crag-api`, and `crag-explorer`, and builds both shared packages. Run it again after a pull that changes dependencies.

Then start everything in one terminal:

```bash
npm run dev-local:start
```

It rebuilds the shared packages, then runs the Auth and Storage emulators, `crag-api`, and `crag-explorer` in `dev-local` mode. Each output line starts with `[emulator]`, `[api]`, or `[explorer]`.

| Service | URL |
| --- | --- |
| Explorer | http://localhost:3005 |
| API | http://localhost:3010 |
| Emulator UI | http://localhost:4000 |

Ctrl-C stops all three. A second Ctrl-C quits without waiting for the emulator to save.

Accounts created in the Auth emulator are stored in gitignored `emulator-data` with the Storage files. The emulator UI shows those users and password-reset messages.

To run one piece alone, use `npm run emulator:start` from the repo root, or `npm run dev-local` in `crag-api` or `crag-explorer`. `npm run dev` in `crag-explorer` reads files from production Firebase Storage instead of the emulator, and offers no sign-in.

See [`crag-api/README.md`](crag-api/README.md) and [`crag-explorer/README.md`](crag-explorer/README.md). `dev-local` signs in against the Auth emulator. Writes send that Firebase ID token as a bearer token. Reads stay anonymous. The explorer still shows edit controls for every signed-in user. The API allows an explorer-crag change when the ID token custom claim `superadmin` is boolean `true`, or when that user is an owner or admin. Extracted crags stay read-only, except their gallery photos and members, which their owners and admins manage like on an explorer crag. A production explorer build signs in against Firebase Authentication when the web config is set. Phone auth stays off, and the project must not be upgraded to Identity Platform. Set `VITE_API_BASE_URL` (no trailing slash) on production builds once the API is public. Image upload uses the Storage emulator via Admin SDK.

## Build

```bash
npm run build
```

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) tests `crag-api`, `crag-explorer`, and `cost-guard` on every pull request and on `main`. A manual run on the `pre-prod` environment rolls out `crag-api` to Firebase App Hosting, then deploys `crag-explorer` to Firebase Hosting.

The daily extract is `data-update.yml` in the private `crag-to-all-pipeline` repo. It runs the external topo extractor (`crag-extract`).

[`.github/workflows/backup-mongo.yml`](.github/workflows/backup-mongo.yml) backs up MongoDB to Storage every day, and [`restore-crag.yml`](.github/workflows/restore-crag.yml) restores one crag on demand. See [Backups in `crag-api/README.md`](crag-api/README.md#backups). Scheduled workflows run only from `main`, so the daily backup starts once v2 is there.

[`.github/workflows/opentopo-tiles.yml`](.github/workflows/opentopo-tiles.yml) builds the offline OpenTopo tile pack of every explorer crag each day. Extracted crags get theirs from the pipeline extract. Both use `syncOpenTopoTiles` in `packages/shared-firebase`. See [OpenTopo tile packs in `crag-api/README.md`](crag-api/README.md#opentopo-tile-packs).

[`.github/workflows/guide-pdfs.yml`](.github/workflows/guide-pdfs.yml) builds the PDF guide of every explorer crag each day, the same way. Extracted crags get theirs from the pipeline extract. Both use `syncGuidePdf` in `packages/shared-firebase`. See [PDF guides in `crag-api/README.md`](crag-api/README.md#pdf-guides).

[`cost-guard/`](cost-guard/) is deployed by hand from Cloud Shell, not by a workflow. See [`cost-guard/README.md`](cost-guard/README.md).

## License

MIT
