import type { Crag } from '@crag-to-all/shared-crag';
import { describe, expect, it, vi } from 'vitest';
import { patchSeoPages } from './patch';
import { buildSeoFiles, type SeoFile } from './seoFiles';

const ORIGIN = 'https://crags-for-all.web.app';
const API = 'https://api.example';

const storageUrl = (path: string) => `https://storage.example/${path}`;

const SHELL = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Crag Explorer</title>
    <script type="module" src="/assets/index-abc123.js"></script>
    <link rel="stylesheet" href="/assets/index-abc123.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

const ROSHKA: Crag = {
  id: 'roshka',
  cragName: 'Roshka',
  published: true,
  country: 'GE',
  routeStats: { routeCount: 8, typeCounts: { Boulder: 8 } },
};

const SHULAVERI: Crag = { id: 'shulaveri', cragName: 'Shulaveri', published: true, country: 'GE' };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** The live files, by URL. Any path it does not hold gets the shell, as the `**` rewrite does. */
type LiveSite = Record<string, string | Response>;

function fakeFetch(catalog: readonly Crag[], live: LiveSite): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url === `${API}/api/crags`) return jsonResponse(catalog);
    const file = live[url];
    if (file instanceof Response) return file;
    return new Response(file ?? live[`${ORIGIN}/index.html`] ?? SHELL, { status: 200 });
  };
}

/** The site as the last run left it for this catalog. */
function patchedSite(catalog: readonly Crag[]): LiveSite {
  const { files } = buildSeoFiles(SHELL, catalog, ORIGIN, storageUrl);
  return Object.fromEntries(files.map((file) => [file.url, file.content]));
}

async function run(catalog: readonly Crag[], live: LiveSite) {
  const publish = vi.fn<(files: readonly SeoFile[], exclude: readonly string[]) => Promise<void>>(
    async () => {},
  );
  const result = await patchSeoPages({
    siteOrigin: `${ORIGIN}/`,
    apiBaseUrl: `${API}/`,
    storageUrl,
    publish,
    fetchImpl: fakeFetch(catalog, live),
  });
  const published = publish.mock.calls[0]?.[0] ?? [];
  return { result, publish, paths: published.map((file) => file.path) };
}

describe('patchSeoPages', () => {
  it('skips the upload when every live file already matches the catalog', async () => {
    const { result, publish } = await run([ROSHKA], patchedSite([ROSHKA]));

    expect(result).toEqual({ published: false, cragPages: 1, skippedIds: [] });
    expect(publish).not.toHaveBeenCalled();
  });

  it('publishes the homepage, sitemap, and crag pages onto a freshly deployed shell', async () => {
    const { result, publish, paths } = await run([ROSHKA, SHULAVERI], {});

    expect(result).toEqual({ published: true, cragPages: 2, skippedIds: [] });
    expect(publish).toHaveBeenCalledOnce();
    expect(paths).toEqual([
      '/index.html',
      '/sitemap.xml',
      '/roshka/index.html',
      '/shulaveri/index.html',
    ]);
    const files = publish.mock.calls[0][0];
    expect(files.every((file) => file.content.length > 0)).toBe(true);
    expect(files[2].content).toContain('/assets/index-abc123.js');
  });

  it('publishes when a crag is new, because its URL still serves the homepage', async () => {
    const { result, paths } = await run([ROSHKA, SHULAVERI], patchedSite([ROSHKA]));

    expect(result.published).toBe(true);
    expect(paths).toContain('/shulaveri/index.html');
  });

  it('publishes without the page of a crag that is no longer published', async () => {
    const hidden = { ...SHULAVERI, published: false };
    const { result, paths } = await run([ROSHKA, hidden], patchedSite([ROSHKA, SHULAVERI]));

    expect(result).toEqual({ published: true, cragPages: 1, skippedIds: [] });
    expect(paths).toEqual(['/index.html', '/sitemap.xml', '/roshka/index.html']);
  });

  it('excludes only the written paths and the crag pages the old sitemap listed', async () => {
    const hidden = { ...SHULAVERI, published: false };
    const { publish } = await run([ROSHKA, hidden], patchedSite([ROSHKA, SHULAVERI]));
    const exclude = publish.mock.calls[0][1];

    expect([...exclude].sort()).toEqual([
      '^/index\\.html$',
      '^/roshka/index\\.html$',
      '^/shulaveri/index\\.html$',
      '^/sitemap\\.xml$',
    ]);
    expect(exclude.some((pattern) => new RegExp(pattern).test('/docs/index.html'))).toBe(false);
  });

  it('aborts instead of publishing when the old sitemap cannot be read', async () => {
    const hidden = { ...SHULAVERI, published: false };
    const live = {
      ...patchedSite([ROSHKA, SHULAVERI]),
      [`${ORIGIN}/sitemap.xml`]: new Response(null, { status: 503 }),
    };
    const publish = vi.fn(async () => {});

    await expect(
      patchSeoPages({
        siteOrigin: ORIGIN,
        apiBaseUrl: API,
        storageUrl,
        publish,
        fetchImpl: fakeFetch([ROSHKA, hidden], live),
      }),
    ).rejects.toThrow('Previous sitemap returned 503');
    expect(publish).not.toHaveBeenCalled();
  });

  it('publishes when a crag page changed', async () => {
    const live = patchedSite([ROSHKA]);
    const renamed = { ...ROSHKA, cragName: 'Roshka Boulders' };

    expect((await run([renamed], live)).result.published).toBe(true);
  });

  it('publishes when a crag gets a new cover', async () => {
    const live = patchedSite([ROSHKA]);
    const covered = { ...ROSHKA, titleImage: `${'b'.repeat(64)}.webp` };

    expect((await run([covered], live)).result.published).toBe(true);
  });

  it('counts a redirect from a crag URL as a page that needs writing', async () => {
    const live = {
      ...patchedSite([ROSHKA]),
      [`${ORIGIN}/roshka`]: new Response(null, { status: 301, headers: { Location: '/roshka/' } }),
    };

    expect((await run([ROSHKA], live)).result.published).toBe(true);
  });

  it('reports a published crag whose id cannot be a page, and writes no page for it', async () => {
    const about = { id: 'about', cragName: 'About', published: true };
    const { result, paths } = await run([ROSHKA, about], {});

    expect(result.skippedIds).toEqual(['about']);
    expect(paths).not.toContain('/about/index.html');
  });

  it('does not publish a shell with no head', async () => {
    const publish = vi.fn(async () => {});
    await expect(patchSeoPages({
      siteOrigin: ORIGIN,
      apiBaseUrl: API,
      storageUrl,
      publish,
      fetchImpl: fakeFetch([ROSHKA], { [`${ORIGIN}/index.html`]: '<html><body>plain</body></html>' }),
    })).rejects.toThrow('Homepage shell has no head to patch');
    expect(publish).not.toHaveBeenCalled();
  });

  it('does not publish when the shell redirects', async () => {
    const publish = vi.fn(async () => {});
    await expect(patchSeoPages({
      siteOrigin: ORIGIN,
      apiBaseUrl: API,
      storageUrl,
      publish,
      fetchImpl: fakeFetch([ROSHKA], {
        [`${ORIGIN}/index.html`]: new Response(null, { status: 301, headers: { Location: '/' } }),
      }),
    })).rejects.toThrow('Homepage shell redirected (301)');
    expect(publish).not.toHaveBeenCalled();
  });

  it('does not publish when the catalog request fails', async () => {
    const publish = vi.fn(async () => {});
    await expect(patchSeoPages({
      siteOrigin: ORIGIN,
      apiBaseUrl: API,
      storageUrl,
      publish,
      fetchImpl: async () => jsonResponse({ error: 'down' }, 500),
    })).rejects.toThrow('Crag catalog returned 500');
    expect(publish).not.toHaveBeenCalled();
  });
});
