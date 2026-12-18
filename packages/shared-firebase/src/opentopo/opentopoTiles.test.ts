import type { BBox, OpenTopoTilePackInfo } from '@crag-to-all/shared-crag';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenTopoPackStorage } from './packStorage';
import { publishOpenTopoPack } from './publishOpenTopoPack';
import { OpenTopoUnavailableError, syncOpenTopoTiles } from './syncOpenTopoTiles';

const PACK_PATH = 'crags/roshka/tiles/opentopo/pack.zip';
const PNG = new Uint8Array([137, 80, 78, 71]);
const REQUIRED: BBox = { south: 42.5, west: 44.7, north: 42.505, east: 44.705 };
/** A whole second, so an HTTP date can name it exactly. */
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const fetchMock = vi.fn(async (_url: string) => new Response(PNG, { status: 200 }));

function storedPack(overrides: Partial<OpenTopoTilePackInfo> = {}): OpenTopoTilePackInfo {
  return {
    bbox: [42.4, 44.6, 42.6, 44.8],
    zoomMin: 10,
    zoomMax: 16,
    packVersion: 4,
    fetchedAt: 1,
    tileCount: 10,
    totalBytes: 100,
    archiveBytes: 200,
    ...overrides,
  };
}

/** In-memory Storage. `files` maps each stored path to its size in bytes. */
function fakeStorage(
  files: Record<string, number> = {},
): OpenTopoPackStorage & { files: Map<string, number> } {
  const stored = new Map(Object.entries(files));
  return {
    files: stored,
    fileSize: vi.fn(async (path: string) => stored.get(path)),
    uploadFile: vi.fn(async (path: string, data: Buffer | string) => {
      stored.set(path, data.length);
    }),
    listFiles: vi.fn(async (prefix: string) =>
      [...stored.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length)),
    ),
    deleteFile: vi.fn(async (path: string) => {
      stored.delete(path);
    }),
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchMock.mockClear();
  fetchMock.mockImplementation(async () => new Response(PNG, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('syncOpenTopoTiles', () => {
  it('skips a crag with no coordinates', async () => {
    expect(await syncOpenTopoTiles(fakeStorage(), 'roshka', null)).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips an area wider than the span cap', async () => {
    const wide = { south: 42, west: 44, north: 42.1, east: 45 };
    expect(await syncOpenTopoTiles(fakeStorage(), 'roshka', wide)).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps a current pack whose zip in Storage matches its metadata', async () => {
    const storage = fakeStorage({ [PACK_PATH]: 200 });
    const existing = storedPack({ archiveBytes: 200 });

    const result = await syncOpenTopoTiles(storage, 'roshka', REQUIRED, existing);

    expect(result).toEqual({ info: existing });
    expect(storage.fileSize).toHaveBeenCalledWith(PACK_PATH);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rebuilds a current pack whose zip is missing from Storage', async () => {
    const result = await syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED, storedPack());

    expect(result?.zip).toBeDefined();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('rebuilds a current pack whose zip is not the size its metadata records', async () => {
    const storage = fakeStorage({ [PACK_PATH]: 150 });

    const result = await syncOpenTopoTiles(storage, 'roshka', REQUIRED, storedPack({ archiveBytes: 200 }));

    expect(result?.zip).toBeDefined();
    expect(result?.info.archiveBytes).toBe(result?.zip?.length);
  });

  it('rebuilds a pack from an older version', async () => {
    const storage = fakeStorage({ [PACK_PATH]: 200 });
    const result = await syncOpenTopoTiles(storage, 'roshka', REQUIRED, storedPack({ packVersion: 3 }));

    expect(result?.zip).toBeDefined();
    expect(result?.info.packVersion).toBe(4);
  });

  it('rebuilds a pack that no longer covers the crag', async () => {
    const storage = fakeStorage({ [PACK_PATH]: 200 });
    const moved = storedPack({ bbox: [42.4, 44.6, 42.502, 44.8] });

    const result = await syncOpenTopoTiles(storage, 'roshka', REQUIRED, moved);

    expect(result?.zip).toBeDefined();
  });

  it('zips every fetched tile under z/x/y.png and pads the bbox', async () => {
    const result = await syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED);

    const entries = Object.keys(unzipSync(new Uint8Array(result!.zip!)));
    expect(entries.length).toBe(fetchMock.mock.calls.length);
    expect(entries.every((name) => /^\d+\/\d+\/\d+\.png$/.test(name))).toBe(true);
    expect(result!.info).toMatchObject({
      zoomMin: 10,
      zoomMax: 16,
      packVersion: 4,
      tileCount: entries.length,
      totalBytes: entries.length * PNG.length,
      archiveBytes: result!.zip!.length,
    });
    const [south, west, north, east] = result!.info.bbox;
    expect(south).toBeLessThan(REQUIRED.south);
    expect(west).toBeLessThan(REQUIRED.west);
    expect(north).toBeGreaterThan(REQUIRED.north);
    expect(east).toBeGreaterThan(REQUIRED.east);
  });

  it('throws without retrying when every tile is not found', async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 404 }));

    await expect(syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED)).rejects.toThrow(
      /all \d+ tiles could not be downloaded/,
    );
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('retries a tile after a server error', async () => {
    vi.useFakeTimers();
    let failed = false;
    fetchMock.mockImplementation(async () => {
      if (!failed) {
        failed = true;
        return new Response(null, { status: 503 });
      }
      return new Response(PNG, { status: 200 });
    });

    const pending = syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED);
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(fetchMock.mock.calls.length).toBe(result!.info.tileCount + 1);
  });

  it('throws, and stops fetching, when a tile still fails after its retries', async () => {
    vi.useFakeTimers({ now: NOW });
    fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));

    const pending = syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED);
    const rejected = Promise.all([
      expect(pending).rejects.toThrow(OpenTopoUnavailableError),
      expect(pending).rejects.toThrow(/OpenTopoMap did not deliver tile \d+\/\d+\/\d+\.png \(HTTP 503\)/),
      expect(pending).rejects.toMatchObject({ tilesDelivered: 0 }),
    ]);
    await vi.runAllTimersAsync();
    await rejected;

    // 3 workers, each with 1 attempt and 3 retries on its first tile, then no more tiles.
    expect(fetchMock).toHaveBeenCalledTimes(3 * 4);
    // The waits double: 1.5 s, 3 s, 6 s.
    expect(Date.now()).toBe(NOW + 10_500);
  });

  it.each([
    ['seconds', '20'],
    ['an HTTP date', new Date(NOW + 20_000).toUTCString()],
  ])('waits for a Retry-After in %s before retrying a tile', async (_form, retryAfter) => {
    vi.useFakeTimers({ now: NOW });
    let throttledUrl: string | undefined;
    const throttledCalls: number[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      throttledUrl ??= url;
      if (url !== throttledUrl) return new Response(PNG, { status: 200 });
      throttledCalls.push(Date.now());
      return throttledCalls.length === 1
        ? new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } })
        : new Response(PNG, { status: 200 });
    });

    const pending = syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED);
    await vi.runAllTimersAsync();
    await pending;

    expect(throttledCalls).toEqual([NOW, NOW + 20_000]);
  });

  it('gives up on a tile, without waiting, when Retry-After is over a minute', async () => {
    vi.useFakeTimers({ now: NOW });
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 429, headers: { 'Retry-After': '3600' } }),
    );

    const pending = expect(syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED)).rejects.toThrow(
      OpenTopoUnavailableError,
    );
    await vi.runAllTimersAsync();
    await pending;

    // 3 workers, each with 1 attempt on its first tile, then no more tiles.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(Date.now()).toBe(NOW);
  });

  it('waits after each tile as long as the tile took, so a pack takes twice as long', async () => {
    vi.useFakeTimers({ now: NOW });
    const started: number[] = [];
    fetchMock.mockImplementation(async () => {
      started.push(Date.now());
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return new Response(PNG, { status: 200 });
    });

    const pending = syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED);
    await vi.runAllTimersAsync();
    const result = await pending;

    // 3 workers: each tile takes 1 s, then its worker waits 1 s.
    expect(started.slice(0, 6)).toEqual([NOW, NOW, NOW, NOW + 2000, NOW + 2000, NOW + 2000]);
    expect(Date.now()).toBe(NOW + Math.ceil(result!.info.tileCount / 3) * 2000);
  });

  it.each([404, 410])('packs the other tiles when the server says one does not exist (HTTP %i)', async (status) => {
    let refusedUrl: string | undefined;
    fetchMock.mockImplementation(async (url: string) => {
      refusedUrl ??= url;
      return url === refusedUrl ? new Response(null, { status }) : new Response(PNG, { status: 200 });
    });

    const result = await syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED);

    expect(result!.info.tileCount).toBe(fetchMock.mock.calls.length - 1);
  });

  it.each([403, 408])(
    'retries a tile that gets HTTP %i, and fails the crag with the tiles that arrived when it keeps failing',
    async (status) => {
      vi.useFakeTimers({ now: NOW });
      let blockedUrl: string | undefined;
      let blockedCalls = 0;
      fetchMock.mockImplementation(async (url: string) => {
        blockedUrl ??= url;
        if (url !== blockedUrl) return new Response(PNG, { status: 200 });
        blockedCalls++;
        return new Response(null, { status });
      });

      const caught = syncOpenTopoTiles(fakeStorage(), 'roshka', REQUIRED).catch((e: unknown) => e);
      await vi.runAllTimersAsync();
      const error = await caught;

      expect(error).toBeInstanceOf(OpenTopoUnavailableError);
      // 1 attempt and 3 retries.
      expect(blockedCalls).toBe(4);
      const delivered = fetchMock.mock.calls.length - blockedCalls;
      expect(delivered).toBeGreaterThan(0);
      expect((error as OpenTopoUnavailableError).tilesDelivered).toBe(delivered);
    },
  );
});

describe('publishOpenTopoPack', () => {
  it('uploads the zip and deletes other files under the tile folder', async () => {
    const storage = fakeStorage({
      [PACK_PATH]: 200,
      'crags/roshka/tiles/opentopo/16/1/2.png': 4,
      'crags/roshka/topo-images/a.jpg': 4,
    });
    const zip = Buffer.from([1, 2, 3]);

    await publishOpenTopoPack(storage, 'roshka', zip);

    expect(storage.uploadFile).toHaveBeenCalledWith(PACK_PATH, zip, 'application/zip');
    expect(storage.deleteFile).toHaveBeenCalledWith('crags/roshka/tiles/opentopo/16/1/2.png', {
      ignoreNotFound: true,
    });
    expect([...storage.files.keys()].sort()).toEqual([PACK_PATH, 'crags/roshka/topo-images/a.jpg']);
  });

  it('keeps the new zip and does not throw when the cleanup fails', async () => {
    const storage = fakeStorage({ 'crags/roshka/tiles/opentopo/16/1/2.png': 4 });
    vi.mocked(storage.deleteFile).mockRejectedValue(new Error('HTTP 503'));

    await expect(publishOpenTopoPack(storage, 'roshka', Buffer.from([1, 2, 3]))).resolves.toBeUndefined();

    expect(storage.files.get(PACK_PATH)).toBe(3);
    expect(console.warn).toHaveBeenCalledWith(
      'Could not delete old OpenTopo tile files for roshka:',
      'HTTP 503',
    );
  });
});
