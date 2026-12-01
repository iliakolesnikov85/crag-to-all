import { SITE_NAME } from './pageSeo';

/** The values behind the head tags of any page. */
export interface PageHeadTags {
  title: string;
  description: string;
  /**
   * Search phrases. A comma inside a phrase becomes a space, because the tag
   * separates phrases with commas. A phrase that is the same as an earlier one
   * after that change is left out. An empty list writes no keywords tag.
   */
  keywords: readonly string[];
  /** Absolute URL of the social preview image. */
  image: string;
  jsonLd: readonly Record<string, unknown>[];
}

/**
 * Matches every tag `renderHeadTags` writes. The app removes these before it
 * writes the tags of the next page, so no page keeps tags from another.
 */
export const MANAGED_HEAD_SELECTOR = [
  'title',
  'meta[name="description"]',
  'meta[name="keywords"]',
  'meta[property^="og:"]',
  'meta[name^="twitter:"]',
  'script[type="application/ld+json"]',
].join(', ');

/** Escapes text for an HTML attribute or an XML text node. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function meta(attribute: 'name' | 'property', key: string, content: string): string {
  return `<meta ${attribute}="${key}" content="${escapeHtml(content)}">`;
}

/**
 * One phrase for the keywords tag. Its commas become spaces, so a crag named
 * "Roshka, Upper Wall" stays one phrase and is not read as "Roshka" and
 * "Upper Wall".
 */
function keywordPhrase(phrase: string): string {
  return phrase.replace(/\s*,[\s,]*/g, ' ').trim();
}

/**
 * The head tags of a page, one string per tag. The patch script writes the
 * homepage's tags into the shell, and the app writes the same tags for each
 * page it shows. They leave out the canonical and URL tags: the shell is
 * served for every path, so a fixed URL would name the homepage on all of
 * them. The app sets the canonical itself.
 */
export function renderHeadTags(head: PageHeadTags): string[] {
  // Dedupe after the commas go: "A, B climbing" and "A B climbing" are one phrase.
  const keywords = [...new Set(head.keywords.map(keywordPhrase))].filter((phrase) => phrase.length > 0);
  const tags = [
    `<title>${escapeHtml(head.title)}</title>`,
    meta('name', 'description', head.description),
    ...(keywords.length > 0 ? [meta('name', 'keywords', keywords.join(', '))] : []),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:title', head.title),
    meta('property', 'og:description', head.description),
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:locale', 'en_US'),
    meta('property', 'og:image', head.image),
    meta('name', 'twitter:card', 'summary_large_image'),
  ];
  for (const block of head.jsonLd) {
    // `<` as an escape keeps a crag name from closing the script early.
    const json = JSON.stringify(block).replace(/</g, '\\u003c');
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  return tags;
}
