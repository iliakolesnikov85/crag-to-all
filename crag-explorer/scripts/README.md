# SEO pages

The built `index.html` is a plain shell. It stays `noindex`.

## Tags

Published crags supply the title, description, keywords, and JSON-LD. Each crag adds one keyword per route type it has (such as "Roshka bouldering"), then "<name> climbing" and "<name> guidebook". The text is built in `@crag-to-all/shared-crag`: `buildHomepageSeo` for the homepage and `cragPageHead` for a crag. The tags are rendered there too, by `renderHeadTags`.

The app writes the same set of tags for every page with that renderer. When a page loads, the app removes every tag that `MANAGED_HEAD_SELECTOR` matches and writes its own, so a page never keeps tags from a pre-rendered file or from the page before it.

## Pre-rendered files

The script in `scripts/patch-homepage-seo` writes these files into the live Hosting version:

- `/index.html`: the shell with the homepage tags.
- `/{id}/index.html` for each published crag: the same shell with that crag's tags and a canonical link to `/{id}`. A crag whose id is not a lowercase slug, or is reserved, gets no page, and the script logs it.
- `/sitemap.xml`: `/` and each crag page. It has no `lastmod`, so the same catalog always gives the same file.

On `/` and on `/{id}`, the tags the app writes equal the pre-rendered file.

The script runs at the end of the app deploy, and again after the nightly route-stats job. The deploy refreshes route stats right before it, so the pages carry the newest totals. The script builds every file from the live shell and the public catalog, and compares each with what the site serves. If they all match, it uploads nothing. Otherwise it clones the live version without the managed files (the three paths above), adds the new ones, and releases it. A crag that is no longer published therefore loses its page. Patching its own output changes nothing. A file patched by an older version comes out clean: the old hash comment, canonical, URL, and geo tags are removed.

## Serving

- A crag's main page is `/{id}`, such as `/roshka`. The old `/{id}/overview` redirects to it in the app.
- An exact file wins over the `**` rewrite, so `/roshka` serves `roshka/index.html`. `firebase.json` sets `"trailingSlash": false`, so `/roshka/` redirects to `/roshka`.
- Every other path, such as `/roshka/map`, still gets the homepage shell through the rewrite. That file has no canonical or URL tag, because it is served for many paths. The app adds a canonical link for the current path when the page loads. Before the app runs, a crawler sees the homepage tags on those paths. This is a known limitation while the site is `noindex`.
- Crag ids cannot be `about`, `admin`, `assets`, `flags`, or `images`, because a crag page at `/{id}` would hide that route or folder.

## Preview images

- The homepage, and any page with no image of its own, uses `/header-bg.png` (1280 x 393). Link previews crop it to about 1.91:1, so its left and right edges are cut off. A 1200 x 630 image would crop better.
- Every page of a crag uses the thumbnail of the crag's gallery cover, the photo marked `title`: a WebP at most 800 px on its longer side, served from Firebase Storage. The full-size copy, up to 2048 px, is too heavy for some apps, such as WhatsApp, to show in a link card. A crag with no cover uses `/header-bg.png`.
- The app and the patch script must build cover URLs from the same Storage bucket, or a crag's pre-rendered page and the app's tags differ. The app reads `VITE_FIREBASE_STORAGE_BUCKET_v2` at build time, and the script reads `FIREBASE_STORAGE_BUCKET_v2`, the name crag-api uses. Both default to `crag-to-all`. In CI, `deploy.yml` and `refresh-route-stats.yml` pass both from the one GitHub variable `FIREBASE_STORAGE_BUCKET_v2`; leave it unset to use the default. crag-api sets its own bucket in `crag-api/apphosting.yaml`, so change it there too.

The patch script reads `API_BASE_URL`, `SITE_ORIGIN`, `FIREBASE_STORAGE_BUCKET_v2` (optional), and `GOOGLE_APPLICATION_CREDENTIALS`. Set `VITE_SITE_URL` at build time (pre-prod uses `https://crags-for-all.web.app`). The app reads it for its canonical links.
