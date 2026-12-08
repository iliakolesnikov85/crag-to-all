import {
  cragPageHead,
  renderHeadTags,
  renderSitemap,
  storageDownloadUrl,
  type Crag,
} from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import { buildSeoFiles, cragPagePathsInSitemap, managedFilePatterns } from './seoFiles';

const ORIGIN = 'https://crags-for-all.web.app';
const COVER = `${'a'.repeat(64)}.webp`;
const SITE_IMAGE = `<meta property="og:image" content="${ORIGIN}/header-bg.png">`;

const storageUrl = (path: string) => storageDownloadUrl('crag-to-all', path);

const SHELL = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Crag Explorer</title>
    <script type="module" src="/assets/index-abc123.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

const ROSHKA: Crag = {
  id: 'roshka',
  cragName: 'Roshka',
  published: true,
  country: 'GE',
  routeStats: { routeCount: 8, typeCounts: { Boulder: 8 } },
  titleImage: COVER,
};
const SHULAVERI: Crag = { id: 'shulaveri', cragName: 'Shulaveri', published: true, country: 'GE' };
const HIDDEN: Crag = { id: 'hidden', cragName: 'Hidden', published: false };
const RESERVED: Crag = { id: 'about', cragName: 'About', published: true };
const NOT_A_SLUG: Crag = { id: 'Upper Wall', cragName: 'Upper Wall', published: true };

describe('buildSeoFiles', () => {
  const catalog = [ROSHKA, HIDDEN, SHULAVERI, RESERVED, NOT_A_SLUG];
  const { files, cragPages, skippedIds } = buildSeoFiles(SHELL, catalog, ORIGIN, storageUrl);
  const byPath = new Map(files.map((file) => [file.path, file]));
  const roshka = byPath.get('/roshka/index.html');

  it('writes the homepage, the sitemap, and one page per published crag with a slug id', () => {
    expect(files.map((file) => [file.path, file.url])).toEqual([
      ['/index.html', `${ORIGIN}/index.html`],
      ['/sitemap.xml', `${ORIGIN}/sitemap.xml`],
      ['/roshka/index.html', `${ORIGIN}/roshka`],
      ['/shulaveri/index.html', `${ORIGIN}/shulaveri`],
    ]);
    expect(skippedIds).toEqual(['about', 'Upper Wall']);
  });

  it('lists in the sitemap exactly the crags that get a page', () => {
    expect(byPath.get('/sitemap.xml')?.content).toBe(renderSitemap(ORIGIN, [ROSHKA, SHULAVERI]));
  });

  it('gives a crag page the head the app writes for it, and its own canonical link', () => {
    for (const tag of renderHeadTags(cragPageHead(ROSHKA, ORIGIN, storageUrl))) {
      expect(roshka?.content).toContain(tag);
    }
    expect(roshka?.content).toContain(`<link rel="canonical" href="${ORIGIN}/roshka">`);
    expect(roshka?.content.match(/<title>/g)).toHaveLength(1);
    expect(roshka?.content).toContain('name="robots" content="noindex, nofollow"');
    expect(roshka?.content).toContain('/assets/index-abc123.js');
  });

  it('previews a crag page with its cover thumbnail, and the homepage and a crag with no cover with the site image', () => {
    const cover = storageUrl(`crags/roshka/images/thumbs/${COVER}`);
    expect(roshka?.content).toContain(`<meta property="og:image" content="${cover}">`);
    expect(roshka?.content).not.toContain(SITE_IMAGE);
    expect(byPath.get('/shulaveri/index.html')?.content).toContain(SITE_IMAGE);
    expect(byPath.get('/index.html')?.content).toContain(SITE_IMAGE);
  });

  it('gives the homepage no canonical, because every other path serves it too', () => {
    expect(byPath.get('/index.html')?.content).not.toContain('rel="canonical"');
  });

  it('writes the same files again from a shell it already patched', () => {
    const patchedShell = byPath.get('/index.html')?.content ?? '';
    expect(buildSeoFiles(patchedShell, catalog, ORIGIN, storageUrl).files).toEqual(files);
    expect(buildSeoFiles(roshka?.content ?? '', catalog, ORIGIN, storageUrl).files).toEqual(files);
  });

  it('counts the crag pages', () => {
    expect(cragPages).toBe(2);
  });

  it('leaves out of the clone exactly the written paths, and no file the build serves', () => {
    const patterns = managedFilePatterns(files, undefined, ORIGIN);
    const matches = (path: string) => patterns.some((pattern) => new RegExp(pattern).test(path));
    expect(files.every((file) => matches(file.path))).toBe(true);
    for (const buildFile of [
      '/assets/index-abc123.js', '/flags/ge.svg', '/sw.js', '/manifest.json', '/icon.svg',
      '/docs/index.html',
    ]) {
      expect(matches(buildFile)).toBe(false);
    }
  });

  it('adds the crag pages that the old sitemap listed and the catalog no longer has', () => {
    const old = renderSitemap(ORIGIN, [ROSHKA, { id: 'gone', published: true }]);
    expect(cragPagePathsInSitemap(old, ORIGIN)).toEqual(['/roshka/index.html', '/gone/index.html']);
    expect(managedFilePatterns(files, old, ORIGIN)).toContain('^/gone/index\\.html$');
  });
});
