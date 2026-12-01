import { describe, expect, it } from 'vitest';
import { renderSitemap } from './sitemap';

const ORIGIN = 'https://crags-for-all.web.app';

describe('renderSitemap', () => {
  it('lists the homepage, then each published crag page in catalog order', () => {
    const xml = renderSitemap(`${ORIGIN}/`, [
      { id: 'shulaveri' },
      { id: 'hidden', published: false },
      { id: 'roshka', published: true },
    ]);

    expect(xml).toBe([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      `  <url><loc>${ORIGIN}/</loc></url>`,
      `  <url><loc>${ORIGIN}/shulaveri</loc></url>`,
      `  <url><loc>${ORIGIN}/roshka</loc></url>`,
      '</urlset>',
      '',
    ].join('\n'));
  });

  it('lists only the homepage when no crag is published', () => {
    const xml = renderSitemap(ORIGIN, [{ id: 'hidden', published: false }]);

    expect(xml.match(/<url>/g)).toHaveLength(1);
    expect(xml).toContain(`<loc>${ORIGIN}/</loc>`);
  });

  it('escapes the URL and gives the same file for the same catalog', () => {
    const crags = [{ id: 'a&b' }];

    expect(renderSitemap('https://example.com/?x=1&y=2', crags)).toContain(
      '<loc>https://example.com/?x=1&amp;y=2/a%26b</loc>',
    );
    expect(renderSitemap(ORIGIN, crags)).toBe(renderSitemap(ORIGIN, crags));
  });
});
