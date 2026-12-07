# crag-api

Local Express API (port **3010**) for crag and sector documents in MongoDB. The database starts empty; create crags and sectors with `POST`.

Catalog and crag reads are anonymous. These routes require `Authorization: Bearer <Firebase ID token>`: `POST /api/crags`, `PATCH /api/crags/:cragId`, image upload, sector `POST` / `PUT` / `PATCH` / `DELETE`, `GET /api/me/memberships`, and `GET` / `PUT` / `DELETE` `/api/crags/:cragId/members`. A missing or invalid token returns **401** `{ error: 'unauthorized' }`. Creating a crag requires a superadmin and does not insert a `crag_members` row. An explorer crag, including its image upload, can be changed by a superadmin, or by a `crag_members` owner or admin. Any other signed-in user gets **403** `{ error: 'forbidden' }`. A superadmin, owner, or admin may list members. Membership upsert and delete are narrower: a superadmin may set or remove `owner` or `admin`; an owner may set or remove `admin` only, and cannot change or remove an owner, including themselves. An admin, or a signed-in user with no row, gets **403**. A missing membership on delete is **404**. Several owners are allowed, and removing the last owner is allowed. The explorer's Authors tab manages members. Extracted crags (`source: external`) keep the nightly extract's content: description, trails, markers, sectors, routes, topo uploads, and the name stay read-only (**403** `read_only`), including for a superadmin. Two things are managed in the app on every crag, extracted ones included: the gallery (`POST .../gallery`, and a `PATCH /api/crags/:cragId` that carries only `images`), by a superadmin or an owner or admin of that crag; and membership, with the same rules as on an explorer crag. The extract keeps the gallery when it replaces the crag. The explorer shows edit controls for a superadmin, or for an owner or admin of that crag; on an extracted crag only the Photos and Authors tabs have them. At sign-in it loads that user's rows from `GET /api/me/memberships`. Production Authentication stays off.

Explorer proxies `/api` to `http://localhost:3010`.

## Local sign-in

Identity for this slice is the Auth emulator on project `crag-to-all`, port **9099**. Start it with the Storage emulator from the repo root (`npm run emulator:start`, Java 21+). The UI is http://localhost:4000. The emulator does not send real mail. Password-reset messages show up there. Google and Facebook sign-in in that UI are fake account forms.

`FIREBASE_USE_EMULATOR` defaults to `true`. The API then sets `FIREBASE_AUTH_EMULATOR_HOST` to `127.0.0.1:9099` before `initializeFirebase`, so `verifyIdToken` accepts emulator tokens without a service account.

Sign in from `crag-explorer` with `npm run dev-local`. That client attaches the ID token on writes. See [`crag-explorer/README.md`](../crag-explorer/README.md).

Phone auth stays disabled. Do not upgrade the project to Firebase Authentication with Identity Platform.

## Superadmin

Superadmin is the custom claim `superadmin` on the Firebase Auth user. The API sets that flag only when the verified ID token has the claim as the boolean `true`. The string `"true"`, the number `1`, and a missing claim are not a superadmin. There is no email allowlist. The API never writes the claim, and per-crag owner and admin stay in MongoDB `crag_members`.

In the Auth emulator UI (http://localhost:4000): Authentication, edit the user, Custom claims, save `{ "superadmin": true }` with a JSON boolean.

The production Firebase console user page has no claims field. From this folder, after `shared-firebase` is built, pass the service account JSON file:

```bash
npm run set-superadmin -- <uid> <service-account.json>
```

That calls `setCustomUserClaims` with `superadmin` set to boolean `true` and keeps any other custom claims. It uses the service account and ignores `FIREBASE_AUTH_EMULATOR_HOST`, so it does not update the Auth emulator.

The claim is copied into the ID token. The explorer refreshes that token when sign-in starts, including a page reload. The API trusts the verified token and does not call `getUser` on each request.

## Run locally

Install MongoDB locally so it listens on `127.0.0.1:27017` (the Windows installer can run it as a service).

Image upload talks to the Firebase Storage emulator (port **9199**). ID tokens are checked by the Auth emulator (port **9099**). Start both from the repo root (Java 21+ required):

```bash
npm run emulator:start
```

Then:

```bash
npm run build-shared-crag
npm run build-shared-firebase
cd crag-api
npm ci
npm run dev-local
```

Or from the repo root: `npm run dev:api`.

Optional `.env` (see `.env.example`): `PORT`, `MONGODB_URI`, `MONGODB_DB`, `FIREBASE_USE_EMULATOR` (default `true`), `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET_v2` (default `crag-to-all`), `FIREBASE_STORAGE_EMULATOR_HOST` (default `127.0.0.1:9199`), `FIREBASE_AUTH_EMULATOR_HOST` (default `127.0.0.1:9099`). An Atlas `MONGODB_URI` includes the database user and password. Mongo and Firebase settings are read by `@crag-to-all/shared-firebase`.

## Backups

MongoDB backups are private gzip Extended JSON files in Firebase Storage, one per run: `backups/mongo/yyyy-MM-ddTHH-mm-ssZ.json.gz` (UTC). Each holds every document in `crags`, `sectors`, and `crag_members`. Images and map-tile packs are not in the file. A restored crag points at the same Storage paths, so a picture that was deleted from Storage does not come back.

Run the scripts from this folder after both shared packages are built. They do not read `.env`. Set the variables in the shell:

- `MONGODB_URI` and `MONGODB_DB`. The scripts refuse to fall back to localhost.
- `FIREBASE_SERVICE_ACCOUNT_KEY` (JSON) or `FIREBASE_SERVICE_ACCOUNT_KEY_PATH` (file), for an account with Storage Object Admin on the bucket.
- Optional `FIREBASE_USE_EMULATOR=true` to use the Storage emulator instead of production Storage.

```bash
npm run backup-mongo                     # write a backup, then delete expired ones
npm run list-backups                     # newest first
npm run restore-crag -- --crag roshka --file backups/mongo/<stamp>.json.gz         # dry run
npm run restore-crag -- --crag roshka --file backups/mongo/<stamp>.json.gz --yes   # write
npm run restore-mongo -- --file backups/mongo/<stamp>.json.gz --yes                # whole database
```

Without `--yes`, a restore prints the counts in the file and in the database, and writes nothing. A restore refuses a file taken from a database other than `MONGODB_DB`, unless you add `--allow-other-db`. Each script refuses an option it does not use, so `restore-mongo -- --crag roshka` stops instead of restoring everything.

- `restore-crag` replaces that crag document, its sectors, and its `crag_members` rows, in one transaction. It brings back a deleted crag. Other crags are not touched. If a backed-up sector id now belongs to another crag, or the crag's `externalId` is taken, the restore stops and changes nothing.
- `restore-mongo` replaces all three collections and drops crags created after the backup. Use it only from a laptop. It fills `crags_restore`, `sectors_restore`, and `crag_members_restore` with the backup and the live indexes, then renames each one over the live collection and creates the API's indexes, so a restore into an empty database gets them too. If filling fails, nothing live changes. If it stops between renames, run it again. The renames are not one transaction, so do not run it near 21:00 UTC: a daily backup taken between them can fail or mix restored crags with old sectors. If one ran anyway, run `backup-mongo` again after the restore so the newest file is clean. Edits saved while it runs are lost. It refuses a file with no crags.
- A restore saves every crag and sector document with a new `updatedAt`, and a `version` of at least the restore time in milliseconds. `crag_members` rows have neither field and are restored as they were. No editor can hold a version that high, so an editor with the crag still open gets a version conflict instead of saving over the restore, even when the crag was deleted after the backup.
- An extracted crag (`source: external`) is replaced again by the next extract run.
- Backups and restores need a replica set: a backup reads one snapshot (MongoDB 5.0 or later), and `restore-crag` uses a transaction. Atlas is one. A standalone local `mongod` is not.

`backup-mongo` refuses to save a database with no crags, which usually means `MONGODB_DB` is wrong. It also reads the file back before uploading it, and fails without saving if a restore would reject it: for example, a crag or sector whose `version` is not a whole number from 1, or a member row without `cragId` or `userId`. The error names the document's `_id`, so you can fix it in MongoDB and run the backup again. It deletes a backup only when it is more than 92 days old, so every backup is kept for at least three months. It never deletes the newest 10 files, and it deletes nothing if the new upload failed. It tries every expired file, even when one delete fails, and a file that is already gone counts as deleted. If any delete fails, the run fails after saving the new backup.

[`.github/workflows/backup-mongo.yml`](../.github/workflows/backup-mongo.yml) runs `backup-mongo` every day at 21:00 UTC, an hour before the extract, and also on demand. GitHub runs scheduled workflows only from `main`, so the daily run starts once v2 is on `main`. Until then, run it by hand.

[`.github/workflows/restore-crag.yml`](../.github/workflows/restore-crag.yml) runs `list`, `preview`, or `restore` for one crag. For `restore`, `confirm` must equal `crag_id`. It reads the `pre-prod` secrets `MONGODB_URI`, `MONGODB_DB`, and `BACKUP_SERVICE_ACCOUNT_KEY`. GitHub shows its Run button only once the file is on `main`.

## OpenTopo tile packs

```bash
npm run sync-tiles                    # every explorer crag, published or hidden
npm run sync-tiles -- --crag roshka   # one explorer crag
```

It needs the same settings as the backup: `MONGODB_URI`, `MONGODB_DB`, and a service account that can write to the bucket. `FIREBASE_USE_EMULATOR=true` writes to the Storage emulator. The zips and the metadata must land in the same environment. The script prints the bucket and the database before it starts, so check both.

For each explorer crag, it builds `crags/<id>/tiles/opentopo/pack.zip` from OpenTopoMap and saves the pack metadata as `opentopoTilePack` on the crag. Extracted crags are left to the pipeline extract. A crag with no coordinates is skipped. A crag whose pack still covers its coordinates, and whose zip in the bucket has the size the metadata records, is left alone. A missing zip, or one of another size, is rebuilt even when the metadata is current. After each tile that arrives, the sync waits as long as that tile took, so it asks OpenTopoMap for tiles half as fast as it could and a pack takes about twice as long. A tile that OpenTopoMap answers with 404 or 410 does not exist, and the pack leaves it out. Any other error, 403 and 408 included, is retried, and a tile that still fails after its retries fails the crag, so a pack with missing tiles is never saved. Each retry waits twice as long as the one before (1.5 s, 3 s, 6 s), and at least as long as OpenTopoMap's `Retry-After`. A `Retry-After` over a minute fails the tile at once. If OpenTopoMap delivers no tile for 3 crags in a row, the run stops and reports the rest as not tried, so an outage ends the run in minutes instead of at the job timeout. A crag that got tiles before one failed does not count toward the 3, so crags with one bad tile do not block the crags after them. The zip is uploaded before the metadata. Saving the metadata does not change the crag's `version` or `updatedAt`, so an open editor gets no version conflict. The content hash covers the pack, so saved offline copies still pick up new tiles. If one crag fails, the others still run, and the run exits with an error that lists the crags that failed.

[`.github/workflows/opentopo-tiles.yml`](../.github/workflows/opentopo-tiles.yml) runs it every day at 23:00 UTC, and also on demand with an optional crag id. It reads the `pre-prod` secrets `MONGODB_URI`, `MONGODB_DB`, and `TILES_SERVICE_ACCOUNT_KEY` (Storage Object Admin on `crag-to-all`).

## HTTP

| Method | Path | Auth | Role |
| --- | --- | --- | --- |
| GET | `/api/crags` | anonymous | Catalog (`{ id, cragId, cragName, source }[]`) |
| POST | `/api/crags` | bearer | Superadmin only. Create empty `explorer` crag (`{ name, cragId? }`). No owner row. |
| GET | `/api/crags/:cragId` | anonymous | Assembled `CragData` plus `version` and `contentHash` |
| GET | `/api/crags/:cragId/content-hash` | anonymous | `{ contentHash }` only, with the same visibility as the crag. The explorer compares it with a saved offline pack. The hash ignores `version` and `updatedAt` (crag and sectors). It covers `opentopoTilePack`, so a new or rebuilt tile pack also marks the saved pack outdated |
| PATCH | `/api/crags/:cragId` | bearer | Crag-level fields (`description`, `trails`, `markers`, `images`); body must include `version`; stale version → **409**. Extracted crag: `images` only; any other field → **403** `read_only` |
| GET | `/api/me/memberships` | bearer | Caller's rows, loaded at sign-in: `{ memberships: [{ cragId, role }] }` |
| GET | `/api/crags/:cragId/members` | bearer | Owner, admin, or superadmin. `{ userId, role }[]`. Explorer and extracted crags alike |
| PUT | `/api/crags/:cragId/members/:userId` | bearer | Upsert `{ role: "owner" \| "admin" }`. Returns `{ userId, role }`. Explorer and extracted crags alike |
| DELETE | `/api/crags/:cragId/members/:userId` | bearer | Remove that row. Missing row → **404**. Explorer and extracted crags alike |
| POST | `/api/crags/:cragId/sectors` | bearer | Add a sector (UUID id, `version: 1`) |
| PUT | `/api/crags/:cragId/sectors/:sectorId` | bearer | Replace that sector; body includes `version`; stale → **409** |
| PATCH | `/api/crags/:cragId/sectors/:sectorId` | bearer | Update sector coordinates (`{ version, geo }`); stale version → **409** |
| DELETE | `/api/crags/:cragId/sectors/:sectorId` | bearer | Remove that sector |
| POST | `/api/crags/:cragId/images` | bearer | Multipart field `image`; Admin SDK upload to `crags/{cragId}/topo-images/{sha256}.{ext}` |
| POST | `/api/crags/:cragId/gallery` | bearer | Multipart field `image`; gallery photo saved as WebP to `crags/{cragId}/images/{name}.webp` (max 2048 px) and `crags/{cragId}/images/thumbs/{name}.webp` (max 800 px), with a new random `{name}` each time. Allowed on extracted crags too |
| GET | `/api/crags/:cragId/gpx` | anonymous | GPX built from current Mongo state (`application/gpx+xml`; no Storage write) |

`POST .../images` checks the bearer token before reading the multipart body. A request without a valid token is **401**, and the file is not stored. A successful upload returns `{ imageFile, storagePath }`. The explorer still loads images from Storage URLs using `imageFile`.

`POST .../gallery` takes the same file as a topo upload: at most 10 MB, and a JPEG, PNG, WebP, or GIF by its first bytes. A baseline JPEG may have up to 100 megapixels, a progressive JPEG or any other format up to 25, because only a baseline JPEG decodes at a reduced size. It turns the photo upright from its EXIF orientation and stores two WebP copies with no metadata, so a phone photo's GPS position is not published. Both get the same new name, 64 random hex digits and `.webp`, and it returns `{ imageFile }`. The same photo uploaded twice is stored twice. The upload only stores the files: save them to the crag with `PATCH /api/crags/:cragId` and `images: [{ imageFile, type? }]`, in display order. Each `imageFile` must be a gallery upload name, may appear once, and at most one image may have `type: "title"`. That image is the crag's cover: the catalog returns its `imageFile` as `titleImage`. A crag with no images leaves `images` out of `GET /api/crags/:cragId`. Removing a photo from `images` does not delete its files from Storage.

## Tests

```bash
npm test
```

Uses an in-memory MongoDB replica set, fake Storage adapters, and a fake ID-token verifier that accepts `Bearer test-token`. That caller has `superadmin: true`. A local MongoDB install and the Firebase emulator are not required. The first run downloads a MongoDB binary (cached afterwards). Write calls without a token, and calls with a bad token, expect **401**. A catalog `GET` without a token stays **200**.
