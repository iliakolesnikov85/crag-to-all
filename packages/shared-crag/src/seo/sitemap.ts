import { escapeHtml } from './headTags';
import { cragPagePath, isPublishedCrag } from './homepageSeo';
import type { Crag } from '../model/types';

/**
 * The sitemap: the homepage, then each published crag's page in catalog order.
 * It has no `lastmod`, `changefreq`, or `priority`. Search engines ignore the
 * last two, and no exact change date is known. The same catalog therefore
 * always gives the same file, so the patch script can tell when nothing changed.
 */
export function renderSitemap(
  origin: string,
  crags: ReadonlyArray<Pick<Crag, 'id' | 'published'>>,
): string {
  const base = origin.trim().replace(/\/+$/, '');
  const urls = [
    `${base}/`,
    ...crags.filter(isPublishedCrag).map((crag) => `${base}${cragPagePath(crag.id)}`),
  ];
  const entries = urls.map((url) => `  <url><loc>${escapeHtml(url)}</loc></url>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}
