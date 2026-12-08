import {
  buildHomepageSeo,
  cragPageHead,
  cragPagePath,
  escapeHtml,
  isPublishedCrag,
  renderHeadTags,
  renderSitemap,
  validateNewCragId,
  type Crag,
  type StorageUrl,
} from '@crag-to-all/shared-crag';
import { injectHeadTags } from './injectHtml';

const SITEMAP_PATH = '/sitemap.xml';
const CRAG_PAGE_PATH = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/index\.html$/;

/** A regex that matches one path and nothing else. */
function exactPathPattern(path: string): string {
  return `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
}

/**
 * A crag gets a page only when its id is a slug that is not reserved, so its
 * folder can never replace a file the app build serves, such as `/assets`.
 */
function hasPageId(crag: Pick<Crag, 'id'>): boolean {
  const check = validateNewCragId(crag.id);
  return check.ok && check.value === crag.id;
}

/**
 * A crag page is served at its own URL only, unlike the homepage file, so it
 * can carry its canonical link. The app updates that link in place.
 */
function cragPage(shell: string, crag: Crag, origin: string, storageUrl: StorageUrl): SeoFile {
  const url = `${origin}${cragPagePath(crag.id)}`;
  const tags = [
    ...renderHeadTags(cragPageHead(crag, origin, storageUrl)),
    `<link rel="canonical" href="${escapeHtml(url)}">`,
  ];
  return { path: `/${crag.id}/index.html`, url, content: injectHeadTags(shell, tags) };
}

/** One file this script writes into the live Hosting version. */
export interface SeoFile {
  /** Its path in the Hosting version, such as `/roshka/index.html`. */
  path: string;
  /** The live URL that serves it, such as `https://…/roshka`. */
  url: string;
  content: string;
}

export interface SeoFiles {
  /** The homepage, the sitemap, then one page per crag. */
  files: SeoFile[];
  /** How many of `files` are crag pages. */
  cragPages: number;
  /** Published crags that got no page, because their id cannot be a folder. */
  skippedIds: string[];
}

/**
 * The crag page paths that a sitemap written by this script lists. A crag that
 * left the catalog is in the old sitemap only, so this finds the page to drop.
 */
export function cragPagePathsInSitemap(sitemap: string, origin: string): string[] {
  const prefix = `${origin}/`;
  const paths: string[] = [];
  for (const match of sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)) {
    if (!match[1].startsWith(prefix)) continue;
    const path = `/${match[1].slice(prefix.length)}/index.html`;
    if (CRAG_PAGE_PATH.test(path)) paths.push(path);
  }
  return paths;
}

/**
 * The clone regexes for a publish: exactly the paths the script writes, plus
 * the crag pages the previous sitemap listed. No other live file is touched.
 */
export function managedFilePatterns(
  files: readonly SeoFile[],
  previousSitemap: string | undefined,
  origin: string,
): string[] {
  const paths = new Set(files.map((file) => file.path));
  paths.add(SITEMAP_PATH);
  for (const path of cragPagePathsInSitemap(previousSitemap ?? '', origin)) paths.add(path);
  return [...paths].map(exactPathPattern);
}

/**
 * The files for the published catalog: the homepage, a sitemap of the
 * homepage and each crag page, and the pages. Each page is the app shell with
 * the head tags the app writes for that path. `storageUrl` builds each crag
 * cover's URL, so it must use the bucket the app reads.
 */
export function buildSeoFiles(
  shell: string,
  crags: readonly Crag[],
  origin: string,
  storageUrl: StorageUrl,
): SeoFiles {
  const published = crags.filter(isPublishedCrag);
  const withPage = published.filter(hasPageId);
  const homepage = renderHeadTags(buildHomepageSeo(published, origin));
  return {
    files: [
      { path: '/index.html', url: `${origin}/index.html`, content: injectHeadTags(shell, homepage) },
      { path: '/sitemap.xml', url: `${origin}/sitemap.xml`, content: renderSitemap(origin, withPage) },
      ...withPage.map((crag) => cragPage(shell, crag, origin, storageUrl)),
    ],
    cragPages: withPage.length,
    skippedIds: published.filter((crag) => !hasPageId(crag)).map((crag) => crag.id),
  };
}
