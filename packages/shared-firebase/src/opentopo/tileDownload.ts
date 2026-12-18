import type { TileCoord } from '@crag-to-all/shared-crag';
import { errorMessage } from '../util/errorMessage';
import { runWithConcurrency } from '../util/runWithConcurrency';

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

class TileHttpError extends Error {
  constructor(
    readonly status: number,
    /** From the Retry-After header, when the server sent one. */
    readonly retryAfterMs?: number,
  ) {
    super(`HTTP ${status}`);
  }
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

export interface DownloadedTiles {
  /** PNG bytes keyed by `z/x/y.png`. */
  pngByPath: Map<string, Uint8Array>;
  totalBytes: number;
  /** Tiles the server says do not exist (404 or 410). A later run gets the same answer. */
  refusedCount: number;
  /**
   * The first tile that still failed after its retries, with the reason. One
   * is enough to drop the pack, so no tile is asked for after it.
   */
  failure?: string;
}

/** Downloads the tiles from OpenTopoMap, a few at a time, at half the rate it answers. */
export async function downloadTiles(tiles: readonly TileCoord[]): Promise<DownloadedTiles> {
  const result: DownloadedTiles = { pngByPath: new Map(), totalBytes: 0, refusedCount: 0 };

  await runWithConcurrency(tiles, TILE_CONCURRENCY, async (tile, index) => {
    // The pack is dropped anyway, so stop asking OpenTopoMap for tiles.
    if (result.failure !== undefined) return;
    const relPath = tileRelativePath(tile);
    try {
      const bytes = await fetchTile(openTopoTileUrl(tile, index));
      result.totalBytes += bytes.length;
      result.pngByPath.set(relPath, bytes);
    } catch (err) {
      if (isRetryableTileError(err)) {
        result.failure ??= `${relPath} (${errorMessage(err)})`;
        return;
      }
      result.refusedCount++;
      console.warn(`Failed to fetch tile ${relPath}:`, errorMessage(err));
    }
  });

  return result;
}
