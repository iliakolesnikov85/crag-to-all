import { zipSync } from 'fflate';
import {
  bboxContains,
  bboxSizeKm,
  bboxSpan,
  cragStoragePath,
  opentopoPackPath,
  padBbox,
  tilesForBbox,
  type BBox,
  type OpenTopoTilePackInfo,
  type TileCoord,
} from '@crag-to-all/shared-crag';
import type { FirebaseStorageService } from './storage';

/** Matches MapTab fitBounds maxZoom; online OpenTopo layer may still allow z17. */
const TILE_ZOOM_MAX = 16;

const TILE_BBOX_PADDING_RATIO = 0.25;
const TILE_BBOX_MIN_PADDING_DEG = 0.003;
/** Safety cap (~60 km) against oversized tile-pack queries. */
const MAX_BBOX_SPAN_DEG = 0.6;
/** Preferred offline min zoom for usable overview when zoomed out. */
const TILE_ZOOM_MIN_PREFERRED = 10;
const TILE_PACK_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Bump when tile pack policy or path layout changes. 3 = z10–16 and an
 * area-based estimate. 4 = no tile left out after its retries, so packs built
 * before that rule, which could have gaps, are rebuilt.
 */
const TILE_PACK_VERSION = 4;

const OPEN_TOPO_SUBDOMAINS = ['a', 'b', 'c'];
const TILE_CONCURRENCY = 3;
const TILE_TIMEOUT_MS = 30_000;
/**
 * After a tile arrives, its worker waits this many times as long as the request
 * took. 1 halves the request rate, so a pack takes twice as long to download,
 * however fast OpenTopoMap answers. OpenTopoMap runs on a small server and asks
 * apps not to load it with mass downloads. A failed request waits for its retry
 * delay instead, so an outage does not take longer to detect.
 */
const TILE_PAUSE_RATIO = 1;
/**
 * HTTP statuses that say the tile does not exist. A later run gets the same
 * answer, so the pack leaves the tile out. Any other error is retried, because
 * a throttle or a CDN can also answer 403 or 408 for a while.
 */
const TILE_MISSING_STATUSES: ReadonlySet<number> = new Set([404, 410]);
/** Attempts after the first one, for any error except a missing tile. */
const TILE_RETRIES = 3;
/** Wait before the first retry. Each later retry waits twice as long: 1.5 s, 3 s, 6 s. */
const TILE_RETRY_DELAY_MS = 1500;
/**
 * Longest Retry-After the sync waits for. A longer one gives up on the tile,
 * which fails the crag, rather than stalling the run. The next run tries again.
 */
const TILE_RETRY_AFTER_MAX_MS = 60_000;
const USER_AGENT =
  'crags-for-all/1.0 (+https://github.com/iliakolesnikov85/crag-to-all; OpenTopoMap tile prefetch)';

/**
 * Mean OpenTopo PNG bytes per tile, calibrated from real packs (~14 KB).
 * Combined with bbox area (km²) via tiles-per-km² at each zoom.
 */
const AVG_BYTES_PER_TILE = 14_000;

/** Earth circumference used for Web Mercator tile edge length (km). */
const EARTH_CIRCUMFERENCE_KM = 40_075.016686;

type TilePackStatus =
  | { kind: 'not-downloaded' }
  | { kind: 'up-to-date' }
  | { kind: 'outdated'; reason: 'bbox' | 'version' };

class TileHttpError extends Error {
  constructor(
    readonly status: number,
    /** From the Retry-After header, when the server sent one. */
    readonly retryAfterMs?: number,
  ) {
    super(`HTTP ${status}`);
  }
}

function bboxToTuple(bbox: BBox): [number, number, number, number] {
  return [bbox.south, bbox.west, bbox.north, bbox.east];
}

function tupleToBbox(tuple: [number, number, number, number]): BBox {
  return {
    south: tuple[0],
    west: tuple[1],
    north: tuple[2],
    east: tuple[3],
  };
}

/** Whether a stored OpenTopo tile pack still covers the required (unpadded) crag bounds. */
function computeTilePackStatus(
  tilePack: OpenTopoTilePackInfo | undefined,
  requiredBbox: BBox,
): TilePackStatus {
  if (!tilePack) return { kind: 'not-downloaded' };
  if (tilePack.packVersion !== TILE_PACK_VERSION) {
    return { kind: 'outdated', reason: 'version' };
  }
  if (!bboxContains(tupleToBbox(tilePack.bbox), requiredBbox)) {
    return { kind: 'outdated', reason: 'bbox' };
  }
  return { kind: 'up-to-date' };
}

/**
 * Estimate pack size from geographic footprint (km × km).
 * At each zoom, tiles ≈ ceil(width/tileKm) × ceil(height/tileKm), then × mean PNG size.
 */
function estimateTilePackBytes(
  bbox: BBox,
  zoomMin: number,
  zoomMax: number = TILE_ZOOM_MAX,
): number {
  const { widthKm, heightKm } = bboxSizeKm(bbox);
  const midLatRad = ((bbox.south + bbox.north) / 2) * (Math.PI / 180);
  const cosLat = Math.max(0.01, Math.cos(midLatRad));

  let total = 0;
  for (let z = zoomMin; z <= zoomMax; z++) {
    const tileKm = (EARTH_CIRCUMFERENCE_KM * cosLat) / 2 ** z;
    const tilesX = Math.max(1, Math.ceil(widthKm / tileKm));
    const tilesY = Math.max(1, Math.ceil(heightKm / tileKm));
    total += tilesX * tilesY * AVG_BYTES_PER_TILE;
  }
  return total;
}

/** Prefer z10–16; raise min zoom only when the area-based estimate exceeds the cap. */
function pickZoomMin(bbox: BBox): number {
  for (let zoomMin = TILE_ZOOM_MIN_PREFERRED; zoomMin <= TILE_ZOOM_MAX; zoomMin++) {
    if (estimateTilePackBytes(bbox, zoomMin, TILE_ZOOM_MAX) <= TILE_PACK_MAX_BYTES) {
      return zoomMin;
    }
  }
  return TILE_ZOOM_MAX;
}

function openTopoTileUrl(tile: TileCoord, subdomainIndex: number): string {
  const s = OPEN_TOPO_SUBDOMAINS[subdomainIndex % OPEN_TOPO_SUBDOMAINS.length];
  return `https://${s}.tile.opentopomap.org/${tile.z}/${tile.x}/${tile.y}.png`;
}

function tileRelativePath(tile: TileCoord): string {
  return `${tile.z}/${tile.x}/${tile.y}.png`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Every error is retried except an HTTP status that says the tile does not exist. */
function isRetryableTileError(error: unknown): boolean {
  return !(error instanceof TileHttpError && TILE_MISSING_STATUSES.has(error.status));
}

/**
 * A Retry-After header as milliseconds from `now`. It holds either seconds or
 * an HTTP date. Undefined when the header is absent or cannot be read.
 */
function parseRetryAfterMs(value: string | null, now: number): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * How long to wait before retry number `attempt + 1`, or undefined to give up.
 * The wait doubles with each retry, and is at least the server's Retry-After.
 */
function retryDelayMs(error: unknown, attempt: number): number | undefined {
  const backoff = TILE_RETRY_DELAY_MS * 2 ** attempt;
  const retryAfter = error instanceof TileHttpError ? error.retryAfterMs : undefined;
  if (retryAfter === undefined) return backoff;
  if (retryAfter > TILE_RETRY_AFTER_MAX_MS) return undefined;
  return Math.max(retryAfter, backoff);
}

/** One request for a tile. A tile that arrives is returned after the `TILE_PAUSE_RATIO` pause. */
async function fetchTileOnce(url: string): Promise<Uint8Array> {
  const startedAt = Date.now();
  const resp = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(TILE_TIMEOUT_MS),
  });
  if (resp.status !== 200) {
    // Discard the unread error body so undici can reuse the connection.
    // A failed cancel must not hide the HTTP status, which decides the retry.
    await resp.body?.cancel().catch(() => undefined);
    throw new TileHttpError(resp.status, parseRetryAfterMs(resp.headers.get('Retry-After'), Date.now()));
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  const pauseMs = (Date.now() - startedAt) * TILE_PAUSE_RATIO;
  if (pauseMs > 0) await sleep(pauseMs);
  return bytes;
}

async function fetchTile(url: string): Promise<Uint8Array> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchTileOnce(url);
    } catch (error) {
      if (attempt >= TILE_RETRIES || !isRetryableTileError(error)) throw error;
      const delay = retryDelayMs(error, attempt);
      if (delay === undefined) throw error;
      await sleep(delay);
    }
  }
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let idx = 0;
  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (idx < items.length) {
        const i = idx++;
        await worker(items[i], i);
      }
    },
  );
  await Promise.all(runners);
}

function errorMessage(error: unknown): unknown {
  return error instanceof Error ? error.message : error;
}

/** The Storage calls the tile pack uses. `getFirebaseStorage()` fits. */
export type OpenTopoPackStorage = Pick<
  FirebaseStorageService,
  'deleteFile' | 'fileSize' | 'listFiles' | 'uploadFile'
>;

export interface PreparedOpenTopoPack {
  info: OpenTopoTilePackInfo;
  /** Set when the live zip must be replaced. Absent when the stored pack is already current. */
  zip?: Buffer;
}

/**
 * OpenTopoMap did not deliver a tile: it timed out, did not connect, or kept
 * answering with an error other than 404 or 410. A run over many crags can
 * stop when crags in a row get no tile at all, rather than wait out the same
 * outage on every crag.
 */
export class OpenTopoUnavailableError extends Error {
  override name = 'OpenTopoUnavailableError';

  constructor(
    message: string,
    /** Tiles that arrived before the crag failed. More than 0 shows OpenTopoMap still answers. */
    readonly tilesDelivered: number,
  ) {
    super(message);
  }
}

/**
 * Downloads and zips tiles when the stored pack is missing or outdated.
 * Reads Storage only to check that the stored zip matches a current pack. Does
 * not write the live pack object: call `publishOpenTopoPack` for that.
 * Returns undefined when the crag has no coordinates or its area is too large.
 * Throws `OpenTopoUnavailableError` when a tile still fails after its retries,
 * so a partial pack is never returned as current. The next run tries again.
 */
export async function syncOpenTopoTiles(
  storage: Pick<OpenTopoPackStorage, 'fileSize'>,
  cragId: string,
  requiredBbox: BBox | null,
  existingPack?: OpenTopoTilePackInfo,
): Promise<PreparedOpenTopoPack | undefined> {
  if (!requiredBbox) {
    console.warn(`Crag "${cragId}" has no coordinates — skipping OpenTopo tiles.`);
    return undefined;
  }

  const paddedBbox = padBbox(requiredBbox, TILE_BBOX_PADDING_RATIO, TILE_BBOX_MIN_PADDING_DEG);
  if (bboxSpan(paddedBbox) > MAX_BBOX_SPAN_DEG) {
    console.warn(
      `Crag "${cragId}" area too large for tile pack (span ${bboxSpan(paddedBbox).toFixed(2)}°) — skipping.`,
    );
    return undefined;
  }

  const status = computeTilePackStatus(existingPack, requiredBbox);
  if (status.kind === 'up-to-date' && existingPack) {
    // The zip and the metadata are written one after the other, and a backup
    // restore brings back only the metadata. A zip that is missing, or whose
    // size is not archiveBytes, is not this pack: clients would unpack the
    // wrong tile count and retry forever. Rebuild it.
    const zipBytes = await storage.fileSize(opentopoPackPath(cragId));
    if (zipBytes === existingPack.archiveBytes) {
      console.log(`OpenTopo tiles up to date for ${cragId} (${existingPack.tileCount} tiles)`);
      return { info: existingPack };
    }
    console.warn(
      zipBytes === undefined
        ? `OpenTopo pack for ${cragId} is current but its zip is not in Storage — rebuilding.`
        : `OpenTopo pack for ${cragId} is current but its zip is ${zipBytes} bytes, not ${existingPack.archiveBytes} — rebuilding.`,
    );
  } else if (status.kind === 'outdated') {
    console.log(`OpenTopo pack for ${cragId} is outdated (${status.reason}) — rebuilding.`);
  }

  const zoomMin = pickZoomMin(paddedBbox);
  const estimatedBytes = estimateTilePackBytes(paddedBbox, zoomMin, TILE_ZOOM_MAX);
  const tiles = tilesForBbox(paddedBbox, zoomMin, TILE_ZOOM_MAX);
  const { widthKm, heightKm } = bboxSizeKm(paddedBbox);

  if (estimatedBytes > TILE_PACK_MAX_BYTES) {
    console.warn(
      `Crag "${cragId}" tile pack estimate ${(estimatedBytes / (1024 * 1024)).toFixed(1)} MB exceeds 10 MB cap at z${zoomMin}–${TILE_ZOOM_MAX} (${tiles.length} tiles) — fetching anyway.`,
    );
  }

  console.log(
    `Fetching OpenTopo tiles for ${cragId}: ${widthKm.toFixed(1)}×${heightKm.toFixed(1)} km, z${zoomMin}–${TILE_ZOOM_MAX}, ${tiles.length} tiles, ~${(estimatedBytes / (1024 * 1024)).toFixed(1)} MB estimated`,
  );

  const pngByPath = new Map<string, Uint8Array>();
  let totalBytes = 0;
  /** Tiles the server says do not exist (404 or 410). A later run gets the same answer. */
  let refusedCount = 0;
  /** Tiles that still failed after their retries. One is enough to drop the pack. */
  const retryFailures: string[] = [];

  await runWithConcurrency(tiles, TILE_CONCURRENCY, async (tile, index) => {
    // The pack is dropped anyway, so stop asking OpenTopoMap for tiles.
    if (retryFailures.length > 0) return;
    const relPath = tileRelativePath(tile);
    try {
      const bytes = await fetchTile(openTopoTileUrl(tile, index));
      totalBytes += bytes.length;
      pngByPath.set(relPath, bytes);
    } catch (err) {
      if (isRetryableTileError(err)) {
        retryFailures.push(`${relPath} (${errorMessage(err)})`);
        return;
      }
      refusedCount++;
      console.warn(`Failed to fetch tile ${relPath}:`, errorMessage(err));
    }
  });

  if (retryFailures.length > 0) {
    throw new OpenTopoUnavailableError(
      `OpenTopo tile sync for ${cragId} failed: OpenTopoMap did not deliver tile ${retryFailures[0]}`,
      pngByPath.size,
    );
  }
  const packedCount = pngByPath.size;
  if (packedCount === 0) {
    throw new Error(
      `OpenTopo tile sync for ${cragId} failed: all ${tiles.length} tiles could not be downloaded`,
    );
  }
  if (refusedCount > 0) {
    console.warn(
      `OpenTopo tile sync for ${cragId}: skipped ${refusedCount}/${tiles.length} tiles the server refused, continuing with ${packedCount}`,
    );
  }

  // level 0 (store): PNGs are already compressed.
  const zipInput: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [path, bytes] of pngByPath) {
    zipInput[path] = [bytes, { level: 0 }];
  }
  const zipBuffer = Buffer.from(zipSync(zipInput));

  const info: OpenTopoTilePackInfo = {
    bbox: bboxToTuple(paddedBbox),
    zoomMin,
    zoomMax: TILE_ZOOM_MAX,
    packVersion: TILE_PACK_VERSION,
    fetchedAt: Date.now(),
    tileCount: packedCount,
    totalBytes,
    archiveBytes: zipBuffer.length,
  };

  console.log(
    `OpenTopo tiles for ${cragId}: packed ${info.tileCount} tiles, ${(info.totalBytes / (1024 * 1024)).toFixed(1)} MB PNGs → ${(info.archiveBytes / (1024 * 1024)).toFixed(1)} MB zip`,
  );

  return { info, zip: zipBuffer };
}

/**
 * Writes the live OpenTopo zip, then deletes any other file left under the
 * crag's tile folder. Throws only when the upload fails. A failed cleanup is
 * logged: the new zip is already live, so the caller must still save its
 * metadata. The next publish tries the cleanup again.
 */
export async function publishOpenTopoPack(
  storage: OpenTopoPackStorage,
  cragId: string,
  zip: Buffer,
): Promise<void> {
  const packPath = opentopoPackPath(cragId);
  await storage.uploadFile(packPath, zip, 'application/zip');

  const prefix = `${cragStoragePath(cragId, 'tiles', 'opentopo')}/`;
  try {
    const existingFiles = await storage.listFiles(prefix);
    for (const rel of existingFiles) {
      if (`${prefix}${rel}` === packPath) continue;
      await storage.deleteFile(`${prefix}${rel}`, { ignoreNotFound: true });
    }
  } catch (error) {
    console.warn(`Could not delete old OpenTopo tile files for ${cragId}:`, errorMessage(error));
  }
}
