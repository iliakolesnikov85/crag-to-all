# crag-explorer

React + Vite PWA for browsing climbing sectors, topos, routes, maps, and downloadable guides.

Crag documents are loaded from crag-api. Images, GPX, PDFs, and offline map-tile packs come from Firebase Storage.

## Development

From the repo root, run `npm run setup` once after a clone, then `npm run dev-local:start`. It starts the emulators, `crag-api`, and this app in `dev-local` mode at http://localhost:3005.

Inside this folder, after `npm run setup`:

```bash
npm run dev          # local API via the /api proxy, production Storage files
npm run dev-local    # local API, Storage emulator at localhost:9199, Auth emulator at 127.0.0.1:9099
npm run build
```

Start `crag-api` on port 3010 before `npm run dev`. Production builds set `VITE_API_BASE_URL` once the API is public. Storage URLs use `VITE_FIREBASE_STORAGE_BUCKET_v2` (default `crag-to-all`). Reads stay anonymous.

## Error reporting

The app sends errors to crag-api's `POST /api/client-errors`, which logs them for Error Reporting under `crag-explorer`. It sends uncaught errors, unhandled rejections, render errors, failed queries and mutations, offline download and map tile failures, and sign-in failures. It skips API error responses, which crag-api has already logged, network failures, aborts, and Firebase Auth errors a user causes, such as a wrong password. Each error is sent once per page load. Reports wait in localStorage while offline, at most 20 for up to 7 days, and go out when the browser is back online or the app next opens. A render error shows Try again and Reload in place of the page, and the header still works. Moving to another page clears it.

Each report names the build's `VITE_APP_RELEASE`: the deploy workflow sets the commit SHA, and local builds say `dev`. Builds write hidden source maps. Hosting does not serve them, and the deploy workflow keeps them for 90 days as the artifact `explorer-sourcemaps-<sha>`.

## Sign in

Local editing with the Auth emulator is three processes: the emulators, `crag-api`, and this app with `npm run dev-local`. `npm run dev-local:start` from the repo root runs all three.

`dev-local` sets `VITE_DEV_LOCAL=true`. The app connects Firebase Auth to `http://127.0.0.1:9099` with a demo web config for project `crag-to-all`. Accounts stay in gitignored `emulator-data` on this machine. The emulator does not send mail. Read the reset and verification messages in the emulator UI at http://localhost:4000. Google and Facebook sign-in there are fake account forms.

`npm run dev` leaves the production web config unset, so the header does not offer sign-in. The local API still checks emulator tokens.

A production build signs in against Firebase Authentication for project `crag-to-all`. The build needs `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID`. See `.env.example`. `authDomain` is `crag-to-all.firebaseapp.com`. Deploy passes those values from the `pre-prod` GitHub environment. The hosted site then shows **Sign in** in the header.

The header **Sign in** button opens a dialog for email sign-in, creating an account, Google, Facebook, and password reset. Creating an email account asks Firebase to send a verification link. **Sign out** sits in that header once an email is shown. The header menu **Profile** dialog can change the name, send the verification link again, and send a password reset. A crag owner can add the account only after the email is verified.

In the Firebase console for project `crag-to-all`, turn on Email/Password, Google, and Facebook. Add authorized domains `crags-for-all.web.app` and `crags-for-all.firebaseapp.com`. Set a support email on the Google OAuth consent screen. For Facebook, create a Meta app, turn on Facebook Login, and paste its App ID and App Secret into the Firebase provider. Add `https://crag-to-all.firebaseapp.com/__/auth/handler` as a valid OAuth redirect URI in that Meta app. Password reset and email verification on the hosted site send a real email.

`getAccessToken()` returns the signed-in user's ID token, or `null` when nobody is signed in. `apiFetch` sends `Authorization: Bearer` when a token is present. The API rejects a write without a valid token (**401**). A signed-out visitor can still load the catalog and a crag.

The explorer shows edit controls for a superadmin, or for an owner or admin of that crag. Sign-in loads that user's rows from `GET /api/me/memberships`. A signed-in user with no row sees no editors. The API allows an explorer-crag change when the ID token custom claim `superadmin` is the boolean `true`, or when that user is an owner or admin in `crag_members`. Extracted crags stay read-only, except the Photos and Authors tabs, where their owners and admins manage the gallery and members like on an explorer crag. In the Auth emulator, set the claim under Authentication, edit user, Custom claims, as `{ "superadmin": true }` (a JSON boolean, not the string `"true"`). In production, run `npm run set-superadmin -- <uid> <service-account.json>` in `crag-api`. After a change, reload the explorer. Sign-in refreshes the ID token, so the new claim is used without signing out. Phone auth stays off. Do not upgrade the project to Firebase Authentication with Identity Platform.

Two people can edit the same crag or sector at once. Every save sends the version it started from, so the API answers **409** when someone else saved first. The explorer then reloads the crag and puts this save's own changes over the other person's version, matching routes by id and gallery or topo photos by file, then sends the result again (`saveWithRebase`, `rebase.ts`). Changes to different routes, or to different fields of one route, both stay, and so do routes both people added. If both changed the same field of the same route, both moved routes, or one deleted a route the other changed, the save stops instead. The page then shows the other person's version, the open editor keeps this draft, and the message names what they changed. A second Save puts this draft over it. Deleting a sector also sends its version: a stale delete reloads the crag and asks to delete again.

The account menu opens **Audit Log** (`/admin/audit`) for a superadmin, and for an owner or admin of at least one crag. It lists saved changes from `GET /api/audit`, newest first, one page at a time with the same pager as the routes list. The API decides what each user sees: a superadmin sees every crag, an owner or admin only their own crags. Filter by crag, action, date range, or the email that made the change, or click a crag, a person, a target, or a route in a row. Routes have no API of their own, so a row names the routes its sector write added, edited, or deleted under its action, and the Action list offers **Route added**, **Route edited**, and **Route deleted** under **Edited sector**. Those match any action that changed routes, so **Route deleted** also finds a sector delete that took routes. The filters stay in the URL, so a filtered view can be shared or bookmarked. A date range uses the browser's time zone. Details opens one entry's changes, or the whole record for a create or a delete.

Any signed-in user keeps a logbook of their ascents. A round checkmark marks each route: in the last column of the Routes tab, just after a route page's title, and left of each route's menu in a sector's route list. It is grey until the user logs an ascent of that route, then green. Grey opens **Log ascent**; green opens **Edit ascent** on the newest ascent of that route, with Delete and **Log another ascent**, since a route can be logged more than once, on different days: the form refuses a day that already has an ascent of that route, and so does the API. The form asks for the day (today by default, never in the future), the ascent type (Onsight, Flash, or Red point, with no onsight on a boulder: `ascentTypesFor`), tries for a red point, the grade the climber felt (`?`, no grade, by default, and `?` again to remove one; it is sent only when chosen, even when it is the route's grade), up to three stars, and a comment. The explorer reads the whole `GET /api/me/ascents` once, matches ascents to routes by route id, and updates that list after each save, so the checkmark changes at once. Signed out or offline, no checkmark shows.

Below its topos, a route page shows **Comments & ascents**, the route's feed from `GET /api/routes/:routeId/feed`, newest day first, 20 at a time with **Show more**. **Comments** lists route comments and the ascents that have a comment or a grade the climber gave; **All Ascents** adds every other ascent. Each entry shows the author's public name, the day, and, for an ascent, its type, tries, the grade the climber gave as **Felt**, and the stars. A signed-in user writes a comment in the box above the list, and edits or deletes their own from its menu; a superadmin or an owner or admin of the crag may delete anyone's. The feed loads again after each comment and after each ascent the user logs, edits, or deletes. Offline, it says it needs a connection.

Each route has `ascentCount`, the ascents of every climber, from `GET /api/crags/:cragId`. A route page shows it next to the grade, and the Routes tab has a sortable **Ascents** column, hidden on narrow screens. Logging or deleting an ascent moves the count in the cached crag at once, and a sector save keeps the counts on screen. The count is left out of `contentHash`, so a saved offline pack is not outdated by new ascents and shows the counts of its download; a pack saved before counts existed shows none.

The account menu opens **Ascents** (`/me/ascents`), the signed-in user's logbook, from the same cached `GET /api/me/ascents`. A separator in the menu sets it and Profile Settings apart from the admin tools. Each row shows the route's first topo as a thumbnail (`topoImageFile`), its name with the stars the climber gave, its sector, grade, crag, and type, the day, and the ascent type. The newest day comes first, and a click on a column header sorts by it. A search box looks through route, sector, and crag names. **Filters** opens a grade slider (`GradeRangeSlider`, shared with the Routes tab), route types, ascent types, and a From and Until day; the button counts the filters that are set. The search box, the Filters button, and the panel that opens are `FilterPanel`, also used by the Routes tab. Each row's menu offers Edit, which opens **Edit ascent**, and Delete, after a confirm. An ascent whose route is gone shows the route as it was, with no links and Delete only. Offline, a logbook not loaded yet waits for the connection, and the menus are hidden. The page is not indexed.

## SEO

A crag's main page is `/{id}`, such as `/roshka`. The old `/{id}/overview` path redirects to it.

Homepage SEO is built from published crags by `buildHomepageSeo` in `@crag-to-all/shared-crag`, and a crag's by `cragPageHead`. After each deploy and after the nightly route-stats job, the GitHub Actions script `scripts/patch-homepage-seo` writes pre-rendered files into the live site: `index.html` with the homepage tags, `/{id}/index.html` with each published crag's tags, and `sitemap.xml` listing them. A crag that is no longer published loses its page. The deploy refreshes route stats first, so the patch reads totals counted by the code it deploys. The site name in those tags is always "Crag Explorer".

The app writes the same set of head tags for each page it shows, with the same renderer the patch script uses (`renderHeadTags`). On `/` and on `/{id}` the tags equal the pre-rendered file. `Homepage`, `AboutPage`, and `CragManagePage` use `usePageHead`, and `SeoDynamic` does it for every page of a crag. A path whose first segment is not a crag gets "Page Not Found" tags, and the screen shown when no crags load gets the tags of a homepage with no crags, so neither keeps the tags of the page before. A sector or route page names that sector or route. Every other crag page describes the crag. Every crag page also carries the crag's keywords and its JSON-LD place, with location, grades, season, and altitude. The app also adds a canonical link, which the patched file leaves out. The canonical link uses `VITE_SITE_URL`, so a visit through a preview host still names the real site. The page text comes from `buildCragSeo`, `buildSectorSeo`, and `buildRouteSeo` in `@crag-to-all/shared-crag`.

Known limitation: only `/` and `/{id}` are pre-rendered. Every other path, such as `/roshka/map` or a sector page, is served the homepage `index.html`, so a crawler that does not run JavaScript sees the homepage tags there. That file has no canonical or URL tag for that reason. The site stays `noindex`. See `scripts/README.md`.
