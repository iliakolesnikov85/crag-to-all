# Homepage SEO

The built `index.html` is a plain shell. It stays `noindex`.

Published crags supply the title, description, heading, keywords, and JSON-LD. Each crag adds one keyword per route type it has (such as "Roshka bouldering"), then "<name> climbing" and "<name> guidebook". The text is built in `@crag-to-all/shared-crag` (`buildHomepageSeo`), and the tags are rendered there too (`renderHeadTags`).

The app writes the same set of tags for every page with that renderer. The patched file only holds the homepage's tags, written ahead for crawlers that do not run JavaScript. When a page loads, the app removes every tag that `MANAGED_HEAD_SELECTOR` matches and writes its own, so a page never keeps tags from the patched file or from the page before it. On `/` the result equals the patched file.

A script writes those tags into the live `index.html`. It runs at the end of the app deploy, and again after the nightly route-stats job. The deploy refreshes route stats before it builds the app, so the patch never reads totals counted by older code. The script downloads the live file, replaces the tags in `<head>`, and leaves the script and stylesheet links as they are. Patching its own output changes nothing, so when the patched file equals the live file the script skips the upload. A file patched by an older version of the script comes out clean: the old hash comment, canonical, URL, and geo tags are removed.

The patched file carries no canonical or URL tag. `/` serves it, and every other app route falls back to it, so a fixed URL would name the homepage on all of them. The app adds a canonical link for the current path when a page loads. Before the app runs, a crawler sees the homepage tags on every path. This is a known limitation while the site is `noindex`.

The social preview image is `/header-bg.png` (1280 x 393). A 1200 x 630 image would crop better in link previews.

The sitemap lists only `/`. `scripts/build.js` writes it to `dist/sitemap.xml`, not to `public/`, because it carries the build date. Set `VITE_SITE_URL` at build time (pre-prod uses `https://crags-for-all.web.app`). Without it, the sitemap uses that same pre-prod host. The app reads the same variable for its canonical links.

The patch script reads `API_BASE_URL`, `SITE_ORIGIN`, and `GOOGLE_APPLICATION_CREDENTIALS`.
