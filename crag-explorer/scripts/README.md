# SEO pages

The built `index.html` is a plain shell. It stays `noindex`.

## Tags

Published crags supply the title, description, heading, keywords, and JSON-LD. Each crag adds one keyword per route type it has (such as "Roshka bouldering"), then "<name> climbing" and "<name> guidebook". The text is built in `@crag-to-all/shared-crag`: `buildHomepageSeo` for the homepage and `cragPageHead` for a crag. The tags are rendered there too, by `renderHeadTags`.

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

The social preview image is `/header-bg.png` (1280 x 393). A 1200 x 630 image would crop better in link previews.

The patch script reads `API_BASE_URL`, `SITE_ORIGIN`, and `GOOGLE_APPLICATION_CREDENTIALS`. Set `VITE_SITE_URL` at build time (pre-prod uses `https://crags-for-all.web.app`). The app reads it for its canonical links.
