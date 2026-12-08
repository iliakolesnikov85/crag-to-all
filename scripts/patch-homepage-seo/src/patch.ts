import type { Crag, StorageUrl } from '@crag-to-all/shared-crag';
import { mapLimit } from './mapLimit';
import { buildSeoFiles, managedFilePatterns, type SeoFile } from './seoFiles';

const SHELL_PATH = '/index.html';
/** Most live-copy requests in flight at once. */
const FETCH_CONCURRENCY = 8;

function originOf(siteOrigin: string): string {
  return siteOrigin.trim().replace(/\/+$/, '');
}

function isCrag(value: unknown): value is Crag {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as { id?: unknown; cragName?: unknown };
  return typeof record.id === 'string' && typeof record.cragName === 'string';
}

async function readOk(response: Response, label: string): Promise<Response> {
  if (!response.ok) throw new Error(`${label} returned ${response.status}`);
  return response;
}

async function loadShell(fetchImpl: typeof fetch, origin: string): Promise<string> {
  const response = await fetchImpl(`${origin}${SHELL_PATH}`, {
    cache: 'no-store',
    redirect: 'manual',
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`Homepage shell redirected (${response.status})`);
  }
  const ok = await readOk(response, 'Homepage shell');
  return ok.text();
}

async function loadCatalog(fetchImpl: typeof fetch, apiBaseUrl: string): Promise<Crag[]> {
  const response = await fetchImpl(`${apiBaseUrl}/api/crags`, { cache: 'no-store' });
  const ok = await readOk(response, 'Crag catalog');
  const payload: unknown = await ok.json();
  if (!Array.isArray(payload)) throw new Error('Crag catalog was not a list');
  return payload.filter(isCrag);
}

/**
 * The live copy of a file. A redirect, an error, or a failed request counts as
 * no copy, so the worst case of a transient failure is one extra publish.
 */
async function liveText(fetchImpl: typeof fetch, url: string): Promise<string | undefined> {
  try {
    const response = await fetchImpl(url, { cache: 'no-store', redirect: 'manual' });
    if (response.status !== 200) return undefined;
    return await response.text();
  } catch (error) {
    console.error(`Could not read the live copy of ${url}:`, error);
    return undefined;
  }
}

/**
 * The sitemap the site serves now, which names the crag pages to remove. Only a
 * 404 means there is none. Any other failure throws, because publishing without
 * the old list would leave an unpublished crag's page live for good.
 */
async function loadPreviousSitemap(
  fetchImpl: typeof fetch,
  origin: string,
): Promise<string | undefined> {
  const response = await fetchImpl(`${origin}/sitemap.xml`, {
    cache: 'no-store',
    redirect: 'manual',
  });
  if (response.status === 404) return undefined;
  if (response.status !== 200) throw new Error(`Previous sitemap returned ${response.status}`);
  return response.text();
}

/**
 * True when every file already equals what the site serves. A new crag fails
 * this, because its URL still serves the homepage. A removed crag fails it,
 * because the sitemap lists it no more.
 */
async function matchesLive(
  fetchImpl: typeof fetch,
  files: readonly SeoFile[],
  shell: string,
): Promise<boolean> {
  const live = await mapLimit(files, FETCH_CONCURRENCY, (file) => (
    file.path === SHELL_PATH ? Promise.resolve(shell) : liveText(fetchImpl, file.url)
  ));
  return files.every((file, index) => live[index] === file.content);
}

export interface PatchSeoPagesInput {
  siteOrigin: string;
  apiBaseUrl: string;
  /** Builds crag cover URLs. It must use the Storage bucket the app reads. */
  storageUrl: StorageUrl;
  fetchImpl?: typeof fetch;
  /** `exclude` holds the clone regexes: exactly the paths this run replaces or drops. */
  publish: (files: readonly SeoFile[], exclude: readonly string[]) => Promise<void>;
}

export interface PatchSeoPagesResult {
  published: boolean;
  /** How many crag pages the published catalog has. */
  cragPages: number;
  /** Published crags with no page, because their id cannot be a folder. */
  skippedIds: string[];
}

/**
 * Writes the homepage, the sitemap, and one page per published crag into the
 * live site when the catalog changes any of them. When every file already
 * equals the live copy, nothing is uploaded.
 */
export async function patchSeoPages(input: PatchSeoPagesInput): Promise<PatchSeoPagesResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const origin = originOf(input.siteOrigin);
  const apiBase = input.apiBaseUrl.trim().replace(/\/+$/, '');
  const catalog = await loadCatalog(fetchImpl, apiBase);
  const shell = await loadShell(fetchImpl, origin);
  const { files, cragPages, skippedIds } = buildSeoFiles(shell, catalog, origin, input.storageUrl);
  if (await matchesLive(fetchImpl, files, shell)) {
    return { published: false, cragPages, skippedIds };
  }
  const previousSitemap = await loadPreviousSitemap(fetchImpl, origin);
  await input.publish(files, managedFilePatterns(files, previousSitemap, origin));
  return { published: true, cragPages, skippedIds };
}
