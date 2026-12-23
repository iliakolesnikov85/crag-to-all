import {
  CRAG_DATA_PROTOCOL,
  cragDataProtocolStatus,
  generateGPX,
} from '@crag-to-all/shared-crag';
import {
  getCrag,
  getCragApiUrl,
  getCragContentHash,
  getCragGpxUrl,
} from '../../api/client';
import { APP_VERSION_ERROR_NAME, reportError } from '../../api/errorReporter';
import { CragData, type OpenTopoTilePackInfo } from '../../types';
import { localDay } from '../common/formatDate';
import { getCragGalleryThumbUrl, getCragImageUrl, getCragTopoThumbUrl } from '../storage/firebaseStorage';
import {
  collectCragGalleryThumbFiles,
  collectCragImageFiles,
  collectCragTopoThumbFiles,
  getOfflineCacheName,
} from './offlineAssets';
import {
  deleteOfflineManifest,
  getOfflineManifest,
  putOfflineManifest,
} from './offlineManifestDb';
import { isOpenTopoTilePacksEquals } from './offlineOpenTopoHelpers';
import { syncCragOpenTopoTiles } from './offlineOpenTopoTiles';

const CONCURRENCY = 4;
/**
 * With a saved pack, stop waiting for the server to answer on a weak signal:
 * open the pack instead, or give up the update check so "Checking for
 * updates…" does not spin. Only the wait for the response headers is timed:
 * a body that is still downloading is a working load.
 */
const NETWORK_TIMEOUT_MS = 7000;
/** A pack of a crag gone from the crag list is removed once its last sync is older than this. */
const UNLISTED_PACK_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const LOAD_FAILED = 'Failed to load crag data';
const FETCH_LATEST_FAILED = 'Failed to fetch latest crag data';
const APP_UPDATE_NEEDED =
  'This crag needs a newer version of the app. Reload the page to update it.';
const PACK_FROM_OLDER_APP =
  'This crag was saved for offline use by an older version of the app. Connect to the internet and update it on the Download tab.';
const SERVER_DATA_OUTDATED =
  'The server sent this crag in an older format, so it cannot be saved for offline use.';

/** The last queued sync or removal of each crag's pack. See `withPackLock`. */
const packWrites = new Map<string, Promise<void>>();

/** The progress bar's count, shared by every fetch of one sync. */
interface FetchProgress {
  done: number;
  readonly total: number;
  readonly onProgress: (progress: OfflineProgress) => void;
}

/**
 * How much of the server's tile pack (`remote`) the device holds, given the
 * pack the manifest records (`saved`). A sync that unpacks only some tiles
 * records the server's pack with a lower `tileCount`.
 */
function mapTilesState(
  saved: OpenTopoTilePackInfo | undefined,
  remote: OpenTopoTilePackInfo | undefined,
): OfflineMapTiles {
  if (!remote) return 'complete';
  if (!saved || saved.tileCount <= 0) return 'missing';
  if (isOpenTopoTilePacksEquals(saved, remote)) return 'complete';
  if (isOpenTopoTilePacksEquals({ ...saved, tileCount: remote.tileCount }, remote)) {
    return 'partial';
  }
  return 'previous';
}

/**
 * A protocol mismatch that a reload or a re-sync fixes. The error reporter
 * skips it: every protocol change causes it on clients running the old app.
 */
function appVersionError(message: string, cause?: unknown): Error {
  return Object.assign(new Error(message), { name: APP_VERSION_ERROR_NAME, cause });
}

function enrichCragData(data: CragData): CragData {
  data.sectors.forEach((sector) => {
    sector.routes.forEach((route) => {
      route.sectorName = sector.name;
    });
  });
  return data;
}

/** Asks the browser not to evict saved packs. Not awaited: Firefox may show a prompt. */
function requestPersistentStorage(): void {
  if (!navigator.storage?.persist) return;
  navigator.storage.persist().catch((error: unknown) => {
    console.warn('Could not request persistent storage:', error);
  });
}

async function fetchAndCache(cache: Cache, url: string): Promise<void> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (${response.status})`);
  }
  await cache.put(url, response);
}

/**
 * Fetches every URL with up to `CONCURRENCY` workers. Without `onFailure`,
 * after the first failure no new URL starts: it waits for the fetches already
 * running, then rethrows, so nothing writes to the cache after it returns.
 * With it, each failure is passed on and the other URLs still load.
 */
async function runWithConcurrency(
  cache: Cache,
  urls: readonly string[],
  progress: FetchProgress,
  onFailure?: (index: number, error: unknown) => void,
): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | undefined;

  const worker = async () => {
    while (!failure && next < urls.length) {
      const index = next++;
      const url = urls[index];
      const label = url.split('/').pop()?.split('?')[0] ?? url;
      progress.onProgress({ done: progress.done, total: progress.total, label });
      try {
        await fetchAndCache(cache, url);
      } catch (error) {
        if (!onFailure) {
          failure ??= { error };
          return;
        }
        onFailure(index, error);
      }
      progress.done++;
      progress.onProgress({ done: progress.done, total: progress.total, label });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, urls.length) }, () => worker()),
  );
  if (failure) throw failure.error;
}

/**
 * Fetches thumbnails and returns the names it could not save. A thumbnail
 * only previews a photo on a card: the gallery cover on the homepage card, a
 * sector topo on an Overview or map card, which falls back to the saved full
 * topo. So a failure is logged, not thrown: the pack still saves, without that
 * name in its manifest, and the next sync tries the thumbnail again.
 */
async function fetchThumbnails(
  cache: Cache,
  cragId: string,
  kind: 'gallery' | 'topo',
  files: readonly string[],
  toUrl: (file: string) => string,
  progress: FetchProgress,
): Promise<Set<string>> {
  const failed = new Set<string>();
  await runWithConcurrency(cache, files.map(toUrl), progress, (index, error) => {
    failed.add(files[index]);
    console.warn(`Could not save the ${kind} thumbnail "${files[index]}" for crag "${cragId}":`, error);
  });
  return failed;
}

/**
 * Deletes saved images the crag no longer uses. Call it only after the new
 * manifest is saved: a manifest that still lists a deleted image makes the
 * next sync skip that image. Never throws. A failed delete leaves an orphan
 * that only takes space, and the manifest no longer lists it, so a later
 * version that uses it again fetches it again.
 */
async function pruneRemovedImages(
  cache: Cache,
  cragId: string,
  previousFiles: readonly string[],
  currentFiles: readonly string[],
  toUrl: (file: string) => string,
): Promise<void> {
  const keep = new Set(currentFiles);
  try {
    for (const file of previousFiles) {
      if (!keep.has(file)) {
        await cache.delete(toUrl(file));
      }
    }
  } catch (error) {
    console.warn(`Could not delete removed images for crag "${cragId}":`, error);
  }
}

/**
 * Runs `task` once every earlier sync or removal of this crag's pack in this
 * tab has settled, so two writes never interleave. Otherwise a first download
 * that fails would delete the cache while another sync still writes to it, and
 * that sync would then save a manifest listing images that are not stored.
 */
function withPackLock<T>(cragId: string, task: () => Promise<T>): Promise<T> {
  const previous = packWrites.get(cragId) ?? Promise.resolve();
  const result = previous.then(task);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  packWrites.set(cragId, settled);
  void settled.then(() => {
    if (packWrites.get(cragId) === settled) packWrites.delete(cragId);
  });
  return result;
}

/** Call it inside `withPackLock`. */
async function deletePack(cragId: string): Promise<void> {
  await caches.delete(getOfflineCacheName(cragId));
  await deleteOfflineManifest(cragId);
  notifyOfflineCragsChanged();
}

async function syncPack(
  cragId: string,
  onProgress: (progress: OfflineProgress) => void,
): Promise<OfflineSyncResult> {
  let raw: CragData;
  try {
    raw = await getCrag(cragId, { cache: 'no-store' });
  } catch (error) {
    console.error('Failed to fetch latest crag data:', error);
    reportError(error, 'offline-sync', { cragId, context: { step: 'fetch' } });
    throw new Error(FETCH_LATEST_FAILED);
  }
  const status = cragDataProtocolStatus(raw);
  if (status === 'newer') throw appVersionError(APP_UPDATE_NEEDED);
  if (status === 'older') throw new Error(SERVER_DATA_OUTDATED);

  // Save exactly what the server sent. enrichCragData changes routes in place.
  const json = JSON.stringify(raw);
  const contentHash = raw.contentHash;
  const cragData = enrichCragData(raw);

  const existing = await getOfflineManifest(cragId);
  const cacheName = getOfflineCacheName(cragId);
  const cache = await caches.open(cacheName);
  const imageFiles = collectCragImageFiles(cragData);
  const galleryThumbFiles = collectCragGalleryThumbFiles(cragData);
  const topoThumbFiles = collectCragTopoThumbFiles(cragData);
  const prevFiles = new Set(existing?.imageFiles ?? []);
  const prevGalleryThumbs = new Set(existing?.galleryThumbFiles ?? []);
  const prevTopoThumbs = new Set(existing?.topoThumbFiles ?? []);
  const topoUrl = (file: string) => getCragImageUrl(cragId, file);
  const galleryThumbUrl = (file: string) => getCragGalleryThumbUrl(cragId, file);
  const topoThumbUrl = (file: string) => getCragTopoThumbUrl(cragId, file);

  // An image name changes whenever its bytes do: topo uploads are named by
  // content hash, each gallery upload gets a new random name, and the extractor
  // never overwrites a stored file. A thumbnail is named after its image. So a
  // saved name is still current, and only new names are fetched.
  const toFetch = imageFiles.filter((file) => !prevFiles.has(file)).map(topoUrl);
  const newGalleryThumbs = galleryThumbFiles.filter((file) => !prevGalleryThumbs.has(file));
  const newTopoThumbs = topoThumbFiles.filter((file) => !prevTopoThumbs.has(file));
  let mapTiles: OfflineMapTiles = 'missing';

  try {
    const total = toFetch.length + newGalleryThumbs.length + newTopoThumbs.length;
    const progress: FetchProgress = { done: 0, total, onProgress };
    onProgress({
      done: 0,
      total,
      label: existing ? 'Syncing…' : 'Starting…',
    });
    await runWithConcurrency(cache, toFetch, progress);
    // One after the other, so no more than CONCURRENCY fetches run at once.
    const failedGalleryThumbs = await fetchThumbnails(
      cache,
      cragId,
      'gallery',
      newGalleryThumbs,
      galleryThumbUrl,
      progress,
    );
    const failedTopoThumbs = await fetchThumbnails(
      cache,
      cragId,
      'topo',
      newTopoThumbs,
      topoThumbUrl,
      progress,
    );

    // Written only after the images, so a failed image fetch keeps the
    // previous JSON, which matches the images already saved.
    await cache.put(
      getCragApiUrl(cragId),
      new Response(json, { headers: { 'Content-Type': 'application/json' } }),
    );
    await cache.put(
      getCragGpxUrl(cragId),
      new Response(
        generateGPX(cragData.sectors, cragData.trails ?? [], cragData.markers ?? [], cragData.name),
        { headers: { 'Content-Type': 'application/gpx+xml; charset=utf-8' } },
      ),
    );

    // Non-fatal: tile hiccups must not fail the JSON/image sync users depend on.
    let opentopoTilePack = existing?.opentopoTilePack;
    try {
      const result = await syncCragOpenTopoTiles(
        cragId,
        cragData,
        existing?.opentopoTilePack,
        (tileProgress) => {
          onProgress({
            done: total + tileProgress.done,
            total: total + tileProgress.total,
            label: tileProgress.label,
          });
        },
      );
      if (result) opentopoTilePack = result;
    } catch (error) {
      console.warn(
        `OpenTopo tile sync failed for crag "${cragId}", keeping previous copy:`,
        error,
      );
      reportError(error, 'offline-tiles', { cragId });
    }

    // The hash covers the tile pack. Saving it with missing or partial tiles
    // would mark the pack up to date, and the user would never be asked to
    // retry the tiles. Without it the pack reads as outdated.
    mapTiles = mapTilesState(opentopoTilePack, cragData.opentopoTilePack);
    const tilesCurrent = mapTiles === 'complete';

    const now = Date.now();
    await putOfflineManifest({
      cragId,
      cragName: cragData.name?.trim() || cragId,
      imageFiles,
      galleryThumbFiles: galleryThumbFiles.filter((file) => !failedGalleryThumbs.has(file)),
      topoThumbFiles: topoThumbFiles.filter((file) => !failedTopoThumbs.has(file)),
      downloadedAt: existing?.downloadedAt ?? now,
      lastSyncedAt: now,
      contentHash: tilesCurrent ? contentHash : undefined,
      protocolVersion: CRAG_DATA_PROTOCOL,
      opentopoTilePack,
    });
  } catch (error) {
    // A first download that fails leaves nothing behind. No other write to
    // this pack runs meanwhile (see withPackLock), so deleting the whole cache
    // pulls nothing from under another sync. A failed update has deleted no
    // image yet. The cache may already hold the new JSON, but it still has
    // every image the old or the new JSON names. One gap: a complete tile
    // sync has already pruned tiles outside the new bbox, so if the manifest
    // write then fails, the old manifest's tile pack has holes until the next
    // update fetches the tiles again.
    reportError(error, 'offline-sync', { cragId, context: { step: existing ? 'update' : 'download' } });
    if (!existing) await caches.delete(cacheName);
    throw error;
  }
  if (existing) {
    await pruneRemovedImages(cache, cragId, existing.imageFiles, imageFiles, topoUrl);
    await pruneRemovedImages(
      cache,
      cragId,
      existing.galleryThumbFiles ?? [],
      galleryThumbFiles,
      galleryThumbUrl,
    );
    await pruneRemovedImages(cache, cragId, existing.topoThumbFiles ?? [], topoThumbFiles, topoThumbUrl);
  }
  notifyOfflineCragsChanged();
  requestPersistentStorage();
  return { mapTiles };
}

/**
 * How much of the crag's latest map tile pack is saved on this device:
 * - `complete`: all of it, or the crag has no tile pack.
 * - `partial`: some tiles did not save, so parts of the map are blank.
 * - `previous`: it did not download, and the map still shows the previous pack.
 * - `missing`: it did not download, and no earlier pack is saved, so the map is blank.
 */
export type OfflineMapTiles = 'complete' | 'partial' | 'previous' | 'missing';

export interface OfflineProgress {
  done: number;
  total: number;
  label: string;
}

export interface OfflineSyncResult {
  /**
   * The rest of the pack is always saved. Anything but `complete` leaves the
   * pack outdated, so an update fetches the tiles again.
   */
  mapTiles: OfflineMapTiles;
}

export interface LoadedCragData {
  data: CragData;
  /**
   * The server could not be reached, or sent a protocol this app cannot read,
   * so `data` is the copy saved on this device.
   */
  fromSavedCopy: boolean;
}

export async function isCragOffline(cragId: string): Promise<boolean> {
  const manifest = await getOfflineManifest(cragId);
  return manifest !== undefined;
}

/** When online: true if the saved pack differs from the crag on the server. */
export async function isOfflineDataOutdated(cragId: string): Promise<boolean> {
  const manifest = await getOfflineManifest(cragId);
  if (!manifest || !navigator.onLine) return false;

  // No contentHash: a legacy pack, or one whose map tiles did not finish.
  // A pack from another protocol needs a re-sync.
  if (!manifest.contentHash) return true;
  if (manifest.protocolVersion !== CRAG_DATA_PROTOCOL) return true;

  try {
    const remote = await getCragContentHash(
      cragId,
      { cache: 'no-store' },
      { headersTimeoutMs: NETWORK_TIMEOUT_MS },
    );
    return remote !== manifest.contentHash;
  } catch (error) {
    console.warn(
      `Could not compare the content hash for crag "${cragId}", assuming up to date:`,
      error,
    );
    return false;
  }
}

/**
 * Download or refresh an offline pack. With no existing manifest this caches
 * everything; otherwise it only fetches new images and prunes removed ones.
 * While another sync or removal of this crag runs, it waits for that first.
 * A failed map tile download does not fail the sync: the result reports it.
 * Nor does a failed thumbnail: the next sync tries it again.
 */
export function syncCragOffline(
  cragId: string,
  onProgress: (progress: OfflineProgress) => void,
): Promise<OfflineSyncResult> {
  return withPackLock(cragId, () => syncPack(cragId, onProgress));
}

/** Waits for a sync of this crag that is still running, then deletes its pack. */
export function removeCragOffline(cragId: string): Promise<void> {
  return withPackLock(cragId, () => deletePack(cragId));
}

/**
 * For a saved pack of a crag that the server's crag list no longer has: the
 * crag was deleted, or this user may no longer see it. Removes the pack once
 * its last sync is more than 90 days before `now`, and keeps a newer one in
 * case the crag comes back. Logs a warning either way. Waits for a sync of
 * this crag that is still running. Resolves `true` when it removed the pack.
 */
export function pruneUnlistedPack(cragId: string, now: number = Date.now()): Promise<boolean> {
  return withPackLock(cragId, async () => {
    const manifest = await getOfflineManifest(cragId);
    if (!manifest) return false;
    const syncedOn = localDay(new Date(manifest.lastSyncedAt));
    if (now - manifest.lastSyncedAt <= UNLISTED_PACK_MAX_AGE_MS) {
      console.warn(
        `Crag "${cragId}" is saved for offline use but is not in the crag list. Keeping its pack, last synced on ${syncedOn}.`,
      );
      return false;
    }
    await deletePack(cragId);
    console.warn(
      `Removed the offline pack of crag "${cragId}": the crag is not in the crag list, and the pack was last synced on ${syncedOn}.`,
    );
    return true;
  });
}

/**
 * Load crag JSON for the app. Falls back to the offline pack when the network
 * fails, times out, or sends a protocol this app cannot read. Never deletes the
 * pack: an outdated pack stays until the user updates or removes it.
 */
export async function loadCragDataJson(cragId: string): Promise<LoadedCragData> {
  const manifest = await getOfflineManifest(cragId);
  // Give up on a slow network only for a pack this app can open. Otherwise the
  // timeout would turn a slow but working load into an error.
  const packOpens = manifest?.protocolVersion === CRAG_DATA_PROTOCOL;
  let failure = LOAD_FAILED;
  let fetchError: unknown;

  try {
    const raw = await getCrag(
      cragId,
      { cache: navigator.onLine ? 'no-store' : 'default' },
      packOpens ? { headersTimeoutMs: NETWORK_TIMEOUT_MS } : {},
    );
    const status = cragDataProtocolStatus(raw);
    if (status === 'current') return { data: enrichCragData(raw), fromSavedCopy: false };
    if (status === 'newer') failure = APP_UPDATE_NEEDED;
    console.warn(
      `Crag "${cragId}" has protocol ${String(raw.protocolVersion)}, this app reads ${CRAG_DATA_PROTOCOL}; trying offline pack`,
    );
  } catch (error) {
    fetchError = error;
    console.warn(
      `Network fetch failed for crag "${cragId}", trying offline pack:`,
      error,
    );
  }

  // Without a manifest there is no pack. Do not open (and so create) a cache.
  // The cause lets the error reporter skip a plain network failure.
  if (!manifest) {
    throw failure === APP_UPDATE_NEEDED
      ? appVersionError(failure, fetchError)
      : Object.assign(new Error(failure), { cause: fetchError });
  }

  const cache = await caches.open(getOfflineCacheName(cragId));
  const cached = await cache.match(getCragApiUrl(cragId));
  // No cause on purpose: a sync saves the manifest after the JSON, so a
  // manifest without its JSON is a broken pack, worth a report even offline.
  if (!cached?.ok) throw new Error(failure);

  const raw: unknown = await cached.json();
  const status = cragDataProtocolStatus(raw);
  // On the next protocol bump, upgrade an older pack here instead of throwing.
  if (status === 'current') return { data: enrichCragData(raw as CragData), fromSavedCopy: true };
  // A newer server means only a reload helps: a re-sync would refuse its data.
  const resyncHelps = status === 'older' && failure !== APP_UPDATE_NEEDED;
  throw appVersionError(resyncHelps ? PACK_FROM_OLDER_APP : APP_UPDATE_NEEDED, fetchError);
}

/** Sum byte sizes of responses in this crag's offline Cache Storage. */
export async function estimateCragOfflineSize(
  cragId: string,
): Promise<number | undefined> {
  if (!cragId || !('caches' in globalThis)) return undefined;
  const cacheName = getOfflineCacheName(cragId);
  const names = await caches.keys();
  if (!names.includes(cacheName)) return 0;

  const cache = await caches.open(cacheName);
  const requests = await cache.keys();
  let total = 0;

  for (const request of requests) {
    const response = await cache.match(request);
    if (!response) continue;

    const contentLength = response.headers.get('content-length');
    if (contentLength) {
      const parsed = Number(contentLength);
      if (Number.isFinite(parsed) && parsed >= 0) {
        total += parsed;
        continue;
      }
    }

    const blob = await response.clone().blob();
    total += blob.size;
  }

  return total;
}

export async function estimateStorage(): Promise<{
  usage?: number;
  quota?: number;
}> {
  if (!navigator.storage?.estimate) return {};
  const { usage, quota } = await navigator.storage.estimate();
  return { usage, quota };
}

export function notifyOfflineCragsChanged(): void {
  window.dispatchEvent(new Event('offline-crags-changed'));
}
