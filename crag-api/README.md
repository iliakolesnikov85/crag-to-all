# crag-api

Local Express API (port **3010**) for crag and sector documents in MongoDB. The database starts empty; create crags and sectors with `POST`.

Catalog and crag reads are anonymous. These routes require `Authorization: Bearer <Firebase ID token>`: `POST /api/crags`, `PATCH /api/crags/:cragId`, image upload, sector `POST` / `PUT` / `PATCH` / `DELETE`, `GET /api/me/memberships`, `PUT /api/me/profile`, `DELETE /api/me`, and `GET` / `PUT` / `DELETE` `/api/crags/:cragId/members`. A missing or invalid token returns **401** `{ error: 'unauthorized' }`. A valid token whose email is not verified (`email_verified` is not `true`) returns **403** `{ error: 'email_not_verified', message }` on every route that takes a token, the anonymous reads included when the token is sent, so no claim, role, ascent, or comment counts before the user verifies. Creating a crag requires a superadmin and does not insert a `crag_members` row. An explorer crag, including its image upload, can be changed by a superadmin, or by a `crag_members` owner or admin. Any other signed-in user gets **403** `{ error: 'forbidden' }`. A superadmin, owner, or admin may list members. Membership upsert and delete are narrower: a superadmin may set or remove `owner` or `admin`; an owner may set or remove `admin` only, and cannot change or remove an owner, including themselves. An admin, or a signed-in user with no row, gets **403**. A missing membership on delete is **404**. Several owners are allowed, and removing the last owner is allowed. The explorer's Authors tab manages members. Extracted crags (`source: external`) keep the nightly extract's content: description, trails, markers, sectors, routes, topo uploads, and the name stay read-only (**403** `read_only`), including for a superadmin. Two things are managed in the app on every crag, extracted ones included: the gallery (`POST .../gallery`, and a `PATCH /api/crags/:cragId` that carries only `images`), by a superadmin or an owner or admin of that crag; and membership, with the same rules as on an explorer crag. The extract keeps the gallery when it replaces the crag. The explorer shows edit controls for a superadmin, or for an owner or admin of that crag; on an extracted crag only the Photos and Authors tabs have them. At sign-in it loads that user's rows from `GET /api/me/memberships`. Any signed-in user, with or without a role, keeps a logbook of their own ascents and writes route comments; see [Logbook and route comments](#logbook-and-route-comments). Each user's comments, ascents, and name changes are limited, and a superadmin can block a spammer; see [Spam limits and moderation](#spam-limits-and-moderation). Production Authentication stays off.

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

Image upload talks to the Firebase Storage emulator (port **9199**). ID tokens are checked by the Auth emulator (port **9099**). Java 21+ is required for the emulators.

From the repo root, run `npm run setup` once after a clone, then `npm run dev-local:start`. It starts the emulators, this API, and the explorer together.

To run the API alone, start the emulators from the repo root with `npm run emulator:start`, then in this folder:

```bash
npm run dev-local
```

It reads `@crag-to-all/shared-crag` and `@crag-to-all/shared-firebase` from their `dist` folders. `npm run dev-local:start` rebuilds both. After you change one of them, rebuild it with `npm run build` in that package.

Optional `.env` (see `.env.example`): `PORT`, `MONGODB_URI`, `MONGODB_DB`, `FIREBASE_USE_EMULATOR` (default `true`), `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET_v2` (default `crag-to-all`), `FIREBASE_STORAGE_EMULATOR_HOST` (default `127.0.0.1:9199`), `FIREBASE_AUTH_EMULATOR_HOST` (default `127.0.0.1:9099`). An Atlas `MONGODB_URI` includes the database user and password. Mongo and Firebase settings are read by `@crag-to-all/shared-firebase`.

## Backups

MongoDB backups are private gzip Extended JSON files in Firebase Storage, one per run: `backups/mongo/yyyy-MM-ddTHH-mm-ssZ.json.gz` (UTC). Each holds every document in `crags`, `sectors`, `crag_members`, and the users' `ascents`, `route_comments`, and `user_profiles`. Files written before the logbook have no `ascents` or `route_comments`, and files written before profiles have no `user_profiles`. A profile keeps its block mark through a backup and a restore. `rate_limits` holds only counters of the current windows and is not backed up. Images and map-tile packs are not in the file. A restored crag points at the same Storage paths, so a picture that was deleted from Storage does not come back.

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

Without `--yes`, a restore prints the counts in the file and in the database, and writes nothing. For a file without ascents, route comments, or user profiles, `restore-mongo` counts only what it replaces and says that it keeps them. A restore refuses a file taken from a database other than `MONGODB_DB`, unless you add `--allow-other-db`. Each script refuses an option it does not use, so `restore-mongo -- --crag roshka` stops instead of restoring everything.

- `restore-crag` replaces that crag document, its sectors, and its `crag_members` rows, in one transaction. It brings back a deleted crag. Other crags are not touched, nor are ascents, route comments, and user profiles: ascents and comments find their routes again by id or upstream id. If a backed-up sector id now belongs to another crag, or the crag's `externalId` is taken, the restore stops and changes nothing.
- `restore-mongo` replaces `crags`, `sectors`, and `crag_members`, and drops crags created after the backup. It also replaces `ascents`, `route_comments`, and `user_profiles` when the file has them, so ascents, comments, and name changes saved after the backup are lost; a file without them leaves them as they are. Use it only from a laptop. It fills `crags_restore`, `sectors_restore`, and `crag_members_restore`, plus `ascents_restore`, `route_comments_restore`, and `user_profiles_restore` when the file has those lists, with the backup and the live indexes, then renames each one over the live collection and creates the API's indexes, so a restore into an empty database gets them too. If filling fails, nothing live changes. If it stops between renames, run it again. The renames are not one transaction, so do not run it near 21:00 UTC: a daily backup taken between them can fail or mix restored crags with old sectors. If one ran anyway, run `backup-mongo` again after the restore so the newest file is clean. Edits saved while it runs are lost. It refuses a file with no crags.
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
npm run sync-tiles:dev-local [-- --crag roshka]   # local MongoDB and the emulators
```

It needs the same settings as the backup: `MONGODB_URI`, `MONGODB_DB`, and a service account that can write to the bucket. `FIREBASE_USE_EMULATOR=true` writes to the Storage emulator. The zips and the metadata must land in the same environment. The script prints the bucket and the database before it starts, so check both.

`sync-tiles:dev-local` passes `--dev-local`, like the pipeline extract: it always uses `mongodb://127.0.0.1:27017`, database `crag-to-all`, and the Storage emulator (`npm run emulator:start` from the repo root), ignores `MONGODB_URI` and `MONGODB_DB`, and needs no service account.

For each explorer crag, it builds `crags/<id>/tiles/opentopo/pack.zip` from OpenTopoMap and saves the pack metadata as `opentopoTilePack` on the crag. Extracted crags are left to the pipeline extract. A crag with no coordinates is skipped. A crag whose pack still covers its coordinates, and whose zip in the bucket has the size the metadata records, is left alone. A missing zip, or one of another size, is rebuilt even when the metadata is current. After each tile that arrives, the sync waits as long as that tile took, so it asks OpenTopoMap for tiles half as fast as it could and a pack takes about twice as long. A tile that OpenTopoMap answers with 404 or 410 does not exist, and the pack leaves it out. Any other error, 403 and 408 included, is retried, and a tile that still fails after its retries fails the crag, so a pack with missing tiles is never saved. Each retry waits twice as long as the one before (1.5 s, 3 s, 6 s), and at least as long as OpenTopoMap's `Retry-After`. A `Retry-After` over a minute fails the tile at once. If OpenTopoMap delivers no tile for 3 crags in a row, the run stops and reports the rest as not tried, so an outage ends the run in minutes instead of at the job timeout. A crag that got tiles before one failed does not count toward the 3, so crags with one bad tile do not block the crags after them. The zip is uploaded before the metadata. Saving the metadata does not change the crag's `version` or `updatedAt`, so an open editor gets no version conflict. The content hash covers the pack, so saved offline copies still pick up new tiles. If one crag fails, the others still run, and the run exits with an error that lists the crags that failed.

[`.github/workflows/opentopo-tiles.yml`](../.github/workflows/opentopo-tiles.yml) runs it every day at 23:00 UTC, and also on demand with an optional crag id. It reads the `pre-prod` secrets `MONGODB_URI`, `MONGODB_DB`, and `TILES_SERVICE_ACCOUNT_KEY` (Storage Object Admin on `crag-to-all`).

## PDF guides

```bash
npm run sync-pdfs                    # every explorer crag, published or hidden
npm run sync-pdfs -- --crag roshka   # one explorer crag
npm run sync-pdfs:dev-local [-- --crag roshka]   # local MongoDB and the emulators
```

It needs the same settings as the tile sync, and `sync-pdfs:dev-local` stays local the same way `sync-tiles:dev-local` does. It also needs Google Chrome: puppeteer-core prints with the installed one, or with the browser at `CHROME_PATH`, and never downloads a browser.

For each explorer crag, it builds `crags/<id>/<id>-guide.pdf`, the guide behind the Download tab's PDF link, with `syncGuidePdf` from `@crag-to-all/shared-firebase/pdf`. Extracted crags are left to the pipeline extract. The guide has a cover (the gallery cover, or a default photo), a table of contents, and a page per topo with its lines and numbered routes, then the sector's routes that are on no topo. Its views are static React components in `packages/shared-firebase/src/guidePdf/views`, separate from the explorer's. The PDF stores a checksum of what it prints and of `GUIDE_PDF_LAYOUT_VERSION`, so an unchanged crag is not printed again; bump that version when the views change. A topo that cannot be downloaded fails the crag, and nothing is uploaded for it. If one crag fails, the others still run, and the run exits with an error that lists the crags that failed.

[`.github/workflows/guide-pdfs.yml`](../.github/workflows/guide-pdfs.yml) runs it every day at 23:30 UTC, and also on demand with an optional crag id. It reads the same `pre-prod` secrets as the tile sync. The runner image already has Google Chrome.

## HTTP

| Method | Path | Auth | Role |
| --- | --- | --- | --- |
| GET | `/api/crags` | anonymous | Catalog (`{ id, cragId, cragName, source }[]`) |
| POST | `/api/crags` | bearer | Superadmin only. Create empty `explorer` crag (`{ name, cragId? }`). No owner row. |
| GET | `/api/crags/:cragId` | anonymous | Assembled `CragData` plus `version` and `contentHash`. Every route has `ascentCount`, the ascents of every climber, 0 included, counted on each read and never stored |
| GET | `/api/crags/:cragId/content-hash` | anonymous | `{ contentHash }` only, with the same visibility as the crag. The explorer compares it with a saved offline pack. The hash ignores `version` and `updatedAt` (crag and sectors), and each route's `ascentCount`, so a new ascent does not mark saved packs outdated and a saved pack keeps the counts of its download. It covers `opentopoTilePack`, so a new or rebuilt tile pack also marks the saved pack outdated |
| PATCH | `/api/crags/:cragId` | bearer | Crag-level fields (`description`, `trails`, `markers`, `images`); body must include `version`; stale version → **409**. Extracted crag: `images` only; any other field → **403** `read_only` |
| GET | `/api/me/memberships` | bearer | Caller's rows, loaded at sign-in: `{ memberships: [{ cragId, role }] }` |
| GET | `/api/crags/:cragId/members` | bearer | Owner, admin, or superadmin. `{ userId, role }[]`. Explorer and extracted crags alike |
| PUT | `/api/crags/:cragId/members/:userId` | bearer | Upsert `{ role: "owner" \| "admin" }`. Returns `{ userId, role }`. Explorer and extracted crags alike |
| DELETE | `/api/crags/:cragId/members/:userId` | bearer | Remove that row. Missing row → **404**. Explorer and extracted crags alike |
| POST | `/api/crags/:cragId/sectors` | bearer | Add a sector (UUID id, `version: 1`) |
| PUT | `/api/crags/:cragId/sectors/:sectorId` | bearer | Replace that sector; body includes `version`; stale → **409** |
| PATCH | `/api/crags/:cragId/sectors/:sectorId` | bearer | Update sector fields (`{ version, geo?, name?, details?, routes?, images? }`); `routes` replaces the whole list; stale version → **409**. A route id may appear once in a sector (**400**) and in one sector only (**409** `already_exists`), since other data names a route by its id |
| DELETE | `/api/crags/:cragId/sectors/:sectorId?version=N` | bearer | Remove that sector if it is still at version `N`; stale → **409**, missing `version` → **400** |
| POST | `/api/crags/:cragId/images` | bearer | Multipart field `image`; topo saved to `crags/{cragId}/topo-images/{sha256}.webp` (max 2048 px), or kept as `{sha256}.{ext}` when WebP would not help, and a thumbnail to `crags/{cragId}/topo-images/thumbs/{sha256}.webp` (max 420 px), named by the SHA-256 of the uploaded bytes |
| POST | `/api/crags/:cragId/gallery` | bearer | Multipart field `image`; gallery photo saved as WebP to `crags/{cragId}/images/{name}.webp` (max 2048 px) and `crags/{cragId}/images/thumbs/{name}.webp` (max 800 px), with a new random `{name}` each time. Allowed on extracted crags too |
| GET | `/api/crags/:cragId/gpx` | anonymous | GPX built from current Mongo state (`application/gpx+xml`; no Storage write) |
| GET | `/api/health` | anonymous | `{ status: "ok" }` when MongoDB answers a ping, **503** `{ status: "unavailable" }` otherwise. For the uptime check |
| GET | `/api/audit` | bearer | Superadmin, or an owner or admin of at least one crag. The audit trail, newest first: `{ entries, nextCursor }`. An owner or admin sees only the entries of their own crags. See [Logging and audit](#logging-and-audit) |
| GET | `/api/me/ascents` | bearer | Any signed-in user. Every ascent of the caller, newest day first: `{ ascents }` (`MyAscents` in shared-crag). No paging. Each ascent carries its route as it is now, with `topoImageFile`, the first topo the route is drawn on, when it has one; see [Logbook and route comments](#logbook-and-route-comments) |
| POST | `/api/routes/:routeId/ascents` | bearer | Any signed-in user. `{ date, type, tries?, gradeOpinion?, rating?, comment? }` (`AscentWrite`). **201** `AscentView`. A missing route, or one of a hidden crag the caller cannot read, is **404**. A second ascent of the route on the same day is **409** `already_exists`. A blocked user is **403** `blocked`, and past the write limit **429** `rate_limited`; see [Spam limits and moderation](#spam-limits-and-moderation) |
| PUT | `/api/ascents/:ascentId` | bearer | The caller's own ascent only; another user's is **404**. Same body; replaces every field the climber wrote. The route stays. Moving it to a day with another ascent of the route is **409** `already_exists`. A blocked user is **403** `blocked` |
| DELETE | `/api/ascents/:ascentId` | bearer | The caller's own ascent, or, for a superadmin or an owner or admin of the ascent's crag, anyone's, such as spam. Anyone else gets **404**, as for a missing ascent. A delete by someone other than the climber writes an `ascent.delete` audit entry. **204**. A blocked user deletes only their own (**403** `blocked`) |
| GET | `/api/routes/:routeId/comments` | anonymous | The route's comments, newest first: `{ comments }` (`RouteCommentList`), each with `author: { uid, name }` and never an email. The name comes from `user_profiles`; see [User profiles](#user-profiles). Same visibility as the crag |
| GET | `/api/routes/:routeId/feed` | anonymous | The route's comments and every climber's ascents in one list (`RouteFeedPage`): `{ items, nextCursor }`, each item `kind: comment` (a `RouteCommentView`) or `kind: ascent` (the climb without the route), with `author: { uid, name }`. Query: `filter` `comments` (default: comments, and ascents with a comment or a `gradeOpinion`) or `all` (every ascent too), `limit` 1 to 50 (default 20), and `cursor`, the `nextCursor` of the previous page; null on the last page. Newest day first: an ascent's day is the day of the climb, a comment's the UTC day it was written; within a day, the latest saved first. Same visibility as the crag. Any other parameter is **400** |
| POST | `/api/routes/:routeId/comments` | bearer | Any signed-in user. `{ comment }`, plain text, 1 to 2000 characters after trimming. **201** `RouteCommentView`. A blocked user is **403** `blocked`, and past the write limit **429** `rate_limited` |
| PUT | `/api/comments/:commentId` | bearer | The author only (**403** for anyone else). `{ comment }`. A blocked user is **403** `blocked` |
| DELETE | `/api/comments/:commentId` | bearer | The author, a superadmin, or an owner or admin of the comment's crag. Anyone else gets **403**. A delete by someone other than the author writes a `comment.delete` audit entry. **204**. A blocked user deletes only their own (**403** `blocked`) |
| PUT | `/api/me/profile` | bearer | Any signed-in user. `{ name }` (`MyProfile`): a string of at most 80 characters after trimming, or `null`; blank or `null` clears the name. Sets the Firebase Auth display name, then the caller's `user_profiles` document. **200** `{ name }`. No Auth directory is **503** `accounts_unavailable`; an Auth failure is **502** `accounts_failed` and changes nothing. A blocked user is **403** `blocked`, and past the write limit **429** `rate_limited`. No audit entry |
| DELETE | `/api/me` | bearer | Any signed-in user. Deletes the caller's account: their comments, ascents, crag roles, and `user_profiles` document, then the Firebase account. Audit entries stay, without the caller's email and name, and without the text of their posts that a moderator deleted. **204**. A superadmin is **409** `superadmin_account`: that account is deleted by hand. A blocked user is **403** `blocked`, so they cannot free their email and sign up again; a block that lands during the delete is **403** too, and the Firebase account stays. No Auth directory is **503** `accounts_unavailable` and deletes nothing; an Auth failure is **502** `account_not_deleted` after the data is gone, and calling again finishes. An ID token of the deleted account stays valid for up to an hour, so a mark in `deleted_accounts` (removed by a TTL index after two hours, and not backed up) makes its writes **403** `account_deleted`. A failed delete lifts the mark. No audit entry |
| GET | `/api/admin/activity` | bearer | Superadmin only. The comments and ascents of every crag, the latest written first, where an edit counts as a write (`updatedAt`), so an old post edited into spam comes back to the top: `{ items, nextCursor, author? }` (`ActivityPage` in shared-crag). Each item has its `createdAt` and `updatedAt`, its `author` (`uid`, public `name`, Auth `email`, `blocked`), and its `route` as it is now. Query: `uid` (one author's items, and `author` adds their totals, `blockedAt`, and `accountDisabled`, whether Firebase Auth disables the account, left out when Auth cannot be read), or `email` instead, the author's whole address in any case, looked up in Firebase Auth (**404** when no account uses it, also for a part of an address, **503** with no Auth directory, **502** when Auth fails; both together are **400**), `from` and `to`, ISO dates bounding when the items were last written, both included, where a date with no time is a whole UTC day, `limit` 1 to 50 (default 20), and `cursor`, the `nextCursor` of the previous page. Any other parameter is **400**. See [Spam limits and moderation](#spam-limits-and-moderation) |
| POST | `/api/users/:uid/block` | bearer | Superadmin only. Blocks the user, deletes every comment and ascent they wrote, and disables their Firebase account. **200** `{ uid, deletedComments, deletedAscents, accountDisabled }` (`UserBlockResult`). `accountDisabled` is false when Auth failed: the user is still blocked, and blocking again retries, as the activity's `author.accountDisabled` keeps saying. The caller's own uid is **400**. Writes a `user.block` audit entry |
| DELETE | `/api/users/:uid/block` | bearer | Superadmin only. Enables the account in Firebase Auth, then clears the block. What the block deleted stays deleted. **204**. No Auth directory is **503** `accounts_unavailable`; an Auth failure is **502** `accounts_failed` and leaves the user blocked. A blocked superadmin is **403** `blocked`, also for their own account. Writes a `user.unblock` audit entry |
| POST | `/api/client-errors` | optional | One explorer error (`ClientErrorReport` in shared-crag), logged for Error Reporting. **204**. A valid token adds the uid; a missing or bad one is not an error. Body at most 16 KB (**413**). At most 30 reports a minute per address and 120 per instance (**429** with `Retry-After`). The address is the one App Hosting puts in `x-fah-client-ip`, never `X-Forwarded-For`, which the sender can write |

`POST .../images` and `POST .../gallery` check the bearer token before reading the multipart body. A request without a valid token is **401**, and the file is not stored. Both take a file of at most 10 MB that is a JPEG, PNG, WebP, or GIF by its first bytes. A baseline JPEG may have up to 100 megapixels, a progressive JPEG or any other format up to 25, because only a baseline JPEG decodes at a reduced size; a larger or unreadable image is **400**. Both turn the photo upright from its EXIF orientation and make WebP copies with no metadata, so a phone photo's GPS position is not published (`convertToWebp` from `@crag-to-all/shared-firebase/images`). Uploads are converted one at a time.

`POST .../images` stores a topo with `prepareTopo` from the same package, which the pipeline extract also uses. It keeps the upload as it is when converting would not help: an upright JPEG or WebP of at most 2048 px, with no GPS position in its EXIF or XMP, whose WebP copy is not smaller. A topo exported for the web is usually one, and WebP at quality 82 makes it about half again as large. Anything else is stored as the WebP copy. Either way it stores a WebP thumbnail of at most 420 px, smaller than a gallery thumbnail because the explorer shows it only in the Overview grid and the map's sector card. Both files are named by the SHA-256 of the uploaded bytes, so the same file uploaded twice is stored once, and it returns `{ imageFile, storagePath }`. Adding it to a sector is a separate sector write. The explorer shows the thumbnail in the Overview grid and the map's sector card, and falls back to the full topo when the thumbnail cannot be loaded.

`POST .../gallery` gives both files the same new name, 64 random hex digits and `.webp`, and returns `{ imageFile }`. The same photo uploaded twice is stored twice. The upload only stores the files: save them to the crag with `PATCH /api/crags/:cragId` and `images: [{ imageFile, type? }]`, in display order. Each `imageFile` must be a gallery upload name, may appear once, and at most one image may have `type: "title"`. That image is the crag's cover: the catalog returns its `imageFile` as `titleImage`. A crag with no images leaves `images` out of `GET /api/crags/:cragId`. Removing a photo from `images` does not delete its files from Storage.

## Logbook and route comments

An ascent (`ascents`) is one user's entry in their logbook: the route, the day (`YYYY-MM-DD`, with no time zone), and how they climbed it.

- `type`: `onsight`, `flash`, or `redpoint`. A boulder (`type: Boulder`) cannot be onsighted (**400**); a route without a type allows all three (`ascentTypesFor` in shared-crag).
- `tries`: a redpoint only, a whole number from 2. An onsight or a flash is the first try.
- `gradeOpinion`: the grade the climber felt, up to 32 characters, which may be the route's grade. Left out, or `?` (the explorer's "no grade"), the climber gave none: the ascent stores none and its views leave the field out.
- `rating`: whole stars from 0 to 3, as on a route. `comment`: up to 2000 characters.
- `date` is a real day from 1900-01-01 to tomorrow in UTC, since east of Greenwich today can already be tomorrow there.
- A climber logs a route at most once a day. Another ascent of the same route on that day, by route id or by upstream id in the same crag, makes a `POST`, or a `PUT` that moves an ascent to that day, **409** `already_exists`. Other days, other routes, and other climbers are not limited. The API checks this before writing and keeps no unique index, so two requests at the same moment could still both pass.
- Blank text, `null`, and a field left out all mean not given. A body with any other field is **400**.

Ascents and route comments store the route's `routeId`, its `cragId`, and, when the route has one, its upstream id as `routeExternalId`, which is never in a response. The extract can give a route a new id, for example when the upstream id of its sector changes; a route that thetopo moves to another sector keeps its id. A read looks a route up by id first, then by upstream id within the same crag, which also finds a route that moved to another sector. The stored id is not rewritten on a read; an ascent's `PUT` saves the route's current id.

An ascent also keeps a snapshot of its route at its last save: name, grade, type, sector name, and crag name. When the route is gone and no route of its crag has its upstream id, the logbook shows the snapshot with `route.id` and `route.sectorId` null and no `topoImageFile`. A route comment keeps no snapshot: it is listed under its route only.

A route's ascents are public: anyone who can read the route reads them, with each climber's public name, in the route's feed (`GET /api/routes/:routeId/feed`), and `GET /api/crags/:cragId` counts them per route. The logbook, `GET /api/me/ascents`, lists the caller's own ascents only, and only the climber edits an ascent.

Neither is deleted with its route or crag.

## User profiles

`user_profiles` holds what other users see of an account next to what it wrote: `{ _id: uid, name, createdAt, updatedAt }`. The email stays in Firebase Auth only. Comments and the route feed read authors' names from it with one query, so a page of them never calls Firebase Auth, and a comment still has its author's name while Auth is down. A user with no profile is listed with `name: null`.

- The first comment or ascent a user writes creates their profile with the `name` claim of their ID token: the name they gave at sign-up, or their Google or Facebook name. A profile that exists is never changed this way, since a token can be up to an hour older than a name saved since.
- `PUT /api/me/profile` changes the name. It writes Firebase Auth first and the profile second, so the two stay in step; if the profile write fails, saving again fixes both, and the explorer's Profile dialog lets the user save the same name again for that. The dialog then reloads the Firebase user and refreshes its ID token, so a profile created later from the token gets the new name. The only other name write is at sign-up: the explorer sets the name given there in Firebase Auth directly, cut to 80 characters.
- Crag members and the audit log still read names and emails from Firebase Auth: they need the email, and only owners and admins open them.
- A superadmin's block sets `blockedAt` and `blockedBy` (their uid) on the profile, and creates the profile of a user who has none.

## Spam limits and moderation

Every user's writes of each kind are limited in fixed windows, aligned to the epoch:

| Write | Limit |
| --- | --- |
| `POST /api/routes/:routeId/comments` | 30 an hour, 100 a day |
| `POST /api/routes/:routeId/ascents` | 60 an hour, 300 a day, enough to move a logbook from another site |
| `PUT /api/me/profile` | 10 an hour, since each call also writes Firebase Auth |

Past a limit the request gets **429** `{ error: 'rate_limited', message, retryAfterSeconds }` and a `Retry-After` header, and nothing is written. The message says when to try again, such as `Too many comments. Try again in 7 minutes.`, and the explorer shows it under the form. Every attempt counts, also one the route then refuses with a **400** or a **409**. Edits and deletes of the user's own posts are not limited, and a superadmin has no limit. The counters are in the `rate_limits` collection, one document per user, kind, and window, so both instances share them. Each write adds one with an atomic upsert, so requests that arrive at once cannot pass together, and a TTL index on `expiresAt` removes a counter once its window ends. The limits are in `DEFAULT_QUOTAS` in `src/http/writeQuota.ts`; tests pass their own through `createApp`'s `writeQuotas`.

A superadmin moderates from the explorer's Activity page (`/admin/activity`), which reads `GET /api/admin/activity`: every new or edited comment and ascent, then all of one author's with their totals. Blocking the author (`POST /api/users/:uid/block`):

1. marks their profile blocked, so every write they make is **403** `blocked` at once: comments, ascents, edits, and name changes, and, for an owner, an admin, or a superadmin, crag, sector, image, member, and block writes and deletes of other users' posts too. A blocked superadmin cannot unblock anyone, their own account included. A disabled Firebase account keeps a valid ID token for up to an hour, and the API does not check revocation, so the Mongo mark is what stops the writes;
2. deletes every comment and ascent they wrote, on every crag;
3. disables their Firebase account, so they cannot sign in again.

A blocked user may still delete their own posts. Unblocking enables the account and clears the mark, but the deleted posts do not come back.

## Logging and audit

### Logs

On App Hosting, where `K_SERVICE` is set, or with `LOG_FORMAT=json`, crag-api writes each log entry as one JSON line, which Cloud Logging stores. Errors go to stderr, the rest to stdout. Locally it writes readable text. `LOG_LEVEL` (`info`, `warning`, `error`, or `silent`) hides the levels below it. Tests run at `error`. Scripts and jobs still log with `console`.

Every request gets an id. It is in the `X-Request-Id` response header, in every **500** body as `requestId`, and on every line the request logs, with the caller's `uid` once the token is verified. When the request is done, crag-api logs one line with the method, the route pattern, the status, the time taken, the `cragId`, and the error code. It logs the pattern, never the URL, so query values such as the account lookup's email stay out. A request that matches no route, such as a 404 or a body the parser rejects, logs its path without the query instead. The line is INFO below 400 and WARNING from 400. To see one request, search Logs Explorer for `jsonPayload.requestId="<id>"`.

### Errors

ERROR lines carry the fields Error Reporting reads, so it groups them, counts them, and emails on a new one. crag-api's own errors are listed under the service `crag-api`, with the App Hosting revision as the version. Expected failures, such as a bad body, a version conflict, or a rejected token, are not errors: the request line names their code.

Explorer errors from `POST /api/client-errors` are listed under `crag-explorer`, with the build's commit as the version. A release that is not a lowercase commit hash or `dev` is listed as `unknown`. Error Reporting parses Chrome and Edge stacks. A Safari or Firefox stack is kept in `clientStack`, and its top frame is the reported location. To read a minified stack, download the source maps for that commit from the deploy workflow's `explorer-sourcemaps-<sha>` artifact.

### Audit trail

Each change that succeeds writes one document to the `audit_log` collection before the response goes out:

- `action`: `crag.create`, `crag.update`, `crag.settings`, `crag.delete`, `sector.create`, `sector.replace`, `sector.update`, `sector.delete`, `member.upsert`, `member.delete`, `image.upload`, `gallery.upload`, `ascent.delete`, `comment.delete`, `user.block`, or `user.unblock`.
- `actor`: the caller's `uid`, `email` (in lowercase), and `superadmin`, as the token named them.
- `cragId`, and `target`: the crag, sector, member, image, ascent, comment, or user, with its name at the time. An ascent's or a comment's label is its route's name, and a user's their public name or email. A block or an unblock names no crag, so only a superadmin reads it; a block's `meta` gives `deletedComments`, `deletedAscents`, and `accountDisabled`.
- For an update, `changes` and the `versions` before and after. A changed field is kept whole before and after. Routes and gallery images are compared one by one, so an edited route is one small change, labelled with its name.
- `subChanges`: the routes the write added, edited, or removed, each as `{ action, id, label }` with `action` one of `route.create`, `route.update`, or `route.delete`. Routes have no API of their own, so a sector update or replace names the routes it changed, a sector create the routes it brought, and a sector delete the routes it took. A reorder, or a sector rename that only copies the new name onto its routes, names no route. Absent when there are none.
- For a create or a delete, a `snapshot` of the crag, sector, or role as the API returns it. A deleted crag's snapshot also lists its member rows and its `externalId`, if it has one.
- For an upload, the file sizes in `meta`.
- `requestId`, which matches the request's log lines.

In `changes`, a value over 16 KB is replaced by `{ omitted: true, bytes }`. A snapshot is kept whole while the entry fits. An entry over 256 KB keeps the field names, replaces the values with their sizes (a snapshot first keeps its fields under 16 KB), and is marked `truncated`. If the write fails, crag-api logs an error and the request still succeeds, since the change is already saved. Failed attempts, such as a **403** or a **409**, are only in the request log. A write that succeeds with no audit entry logs the warning `A change was saved without an audit entry`, which means a route is missing its audit call.

Ascents and route comments belong to the user who wrote them, not to a crag, so their writes have no entry. The exception is an ascent or a comment deleted by someone other than its author, a superadmin or an owner or admin of the crag: that writes `ascent.delete` or `comment.delete` with the ascent or comment as it was, an ascent with its climber's `uid`, which the crag's owners and admins can read.

Restores leave `audit_log` alone. Entries are never deleted for now. When a user deletes their account (`DELETE /api/me`), their uid stays, but their email, the label of a block or an unblock, and the author name and `comment` in the snapshots of their moderated posts are removed.

`GET /api/audit` takes the filters `cragId`, `uid`, `email` (the actor's email as the entry recorded it: the whole address, in any case), `action`, `subAction` (entries with a sub-change of that kind, under any action, so `route.delete` also finds sector deletes that took routes), `routeId` (entries that added, edited, or removed that route; with `subAction`, the same sub-change must match both), `targetId`, `from`, and `to` (dates, inclusive; a date with no time is a UTC day, so `from=2026-12-01&to=2026-12-01` is all of that day), and `limit` (1 to 100, default 50). Pass `nextCursor` back as `cursor` for the next, older page. Each entry adds `id`, `ts` as an ISO string, and `actorAccount`, the actor's current Auth name and email, or null when it cannot be read. Unknown parameters are **400**.

A superadmin reads every entry. An owner or admin reads only the entries of the crags they own or administer: a `cragId` outside those crags is **403**, and so is a signed-in user with no such crag. The explorer shows the trail on its Audit Log page.

### Console setup

Set these up once in the `crag-to-all` project. None needs code.

- Error Reporting: turn on notifications for new errors, by email.
- Cloud Monitoring: an uptime check that sends `GET /api/health` to the App Hosting URL every 15 minutes, with an email alert when it fails.
- Atlas: an alert on the cluster's storage size, since `audit_log` grows with every change.

## Tests

```bash
npm test
```

Uses an in-memory MongoDB replica set, fake Storage adapters, and a fake ID-token verifier that accepts `Bearer test-token`. That caller has `superadmin: true`. A local MongoDB install and the Firebase emulator are not required. The first run downloads a MongoDB binary (cached afterwards). Write calls without a token, and calls with a bad token, expect **401**. A token of an unverified account expects **403** `email_not_verified`. A catalog `GET` without a token stays **200**.
