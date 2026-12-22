import { IDBObjectStore } from 'fake-indexeddb';
import { zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CragData, OpenTopoTilePackInfo } from '../../types';
import { CRAG_DATA_PROTOCOL } from '../../types';
import { getAccessToken } from '../../api/auth';
import { getCragApiUrl, getCragGpxUrl } from '../../api/client';
import { APP_VERSION_ERROR_NAME } from '../../api/errorReporter';
import {
  SAMPLE_CRAG_ID,
  SAMPLE_IMAGE_FILE,
  sampleCragData,
} from '../../test/fixtures/cragData';
import { jsonResponse, okResponse, requestUrl, setNavigatorOnLine } from '../../test/helpers';
import {
  getCragGalleryImageUrl,
  getCragGalleryThumbUrl,
  getCragImageUrl,
  getCragOpenTopoPackUrl,
  getCragTopoThumbUrl,
} from '../storage/firebaseStorage';
import { collectCragImageFiles, collectCragTopoThumbFiles, getOfflineCacheName } from './offlineAssets';
import {
  estimateCragOfflineSize,
  isCragOffline,
  isOfflineDataOutdated,
  loadCragDataJson,
  pruneUnlistedPack,
  removeCragOffline,
  syncCragOffline,
  type OfflineProgress,
} from './offlineCrag';
import {
  getOfflineManifest,
  putOfflineManifest,
  type OfflineCragManifest,
} from './offlineManifestDb';

vi.mock('../../api/auth', () => ({
  getAccessToken: vi.fn(async () => null),
}));

const STALE_IMAGE_FILE = 'old.jpg';
const NEW_IMAGE_FILE = 'new-hash.jpg';
const SERVER_HASH = 'server-hash';
const APP_UPDATE_NEEDED = /needs a newer version of the app/;
const PACK_FROM_OLDER_APP = /saved for offline use by an older version of the app/;
/** The error reporter skips errors with this name. */
const APP_VERSION_ERROR = { name: APP_VERSION_ERROR_NAME };

const NETWORK_TIMEOUT_MS = 7000;

const contentHashUrl = `${getCragApiUrl(SAMPLE_CRAG_ID)}/content-hash`;
const TILE_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** A promise plus the function that resolves it. */
function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Fakes only the timers the headers timeout uses. fake-indexeddb keeps real `setImmediate`. */
function useFakeTimeouts(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** `null` leaves the hash out, as an older API would. */
function withHash(data: CragData, contentHash: string | null = SERVER_HASH): CragData {
  const copy = structuredClone(data);
  if (contentHash === null) delete copy.contentHash;
  else copy.contentHash = contentHash;
  return copy;
}

function withProtocol(data: CragData, protocolVersion: number | undefined): CragData {
  const copy: Partial<CragData> = structuredClone(data);
  if (protocolVersion === undefined) delete copy.protocolVersion;
  else copy.protocolVersion = protocolVersion;
  return copy as CragData;
}

function manifest(overrides: Partial<OfflineCragManifest> = {}): OfflineCragManifest {
  return {
    cragId: SAMPLE_CRAG_ID,
    cragName: 'Test Crag',
    imageFiles: [],
    downloadedAt: 1,
    lastSyncedAt: 1,
    contentHash: SERVER_HASH,
    protocolVersion: CRAG_DATA_PROTOCOL,
    ...overrides,
  };
}

/** A one-tile pack at zoom 0. */
function tilePack(overrides: Partial<OpenTopoTilePackInfo> = {}): OpenTopoTilePackInfo {
  return {
    bbox: [0, 0, 0, 0],
    zoomMin: 0,
    zoomMax: 0,
    packVersion: 3,
    fetchedAt: 1,
    tileCount: 1,
    totalBytes: TILE_PNG.byteLength,
    archiveBytes: 10,
    ...overrides,
  };
}

/** Serves `pack.zip` with these entries, or with `status` when it is a number. */
function servePackZip(
  entries: Record<string, Uint8Array> | number,
): (url: string) => Promise<Response> | null {
  return (url) => {
    if (url !== getCragOpenTopoPackUrl(SAMPLE_CRAG_ID)) return null;
    if (typeof entries === 'number') {
      return Promise.resolve(new Response('nope', { status: entries }));
    }
    return Promise.resolve(new Response(zipSync(entries)));
  };
}

function mockSyncFetches(
  data: CragData,
  options: { extra?: (url: string) => Promise<Response> | null } = {},
): string[] {
  const fetched: string[] = [];
  const imageFiles = collectCragImageFiles(data);
  const topoThumbFiles = collectCragTopoThumbFiles(data);
  vi.mocked(fetch).mockImplementation((input) => {
    const url = requestUrl(input);
    fetched.push(url);
    const extra = options.extra?.(url);
    if (extra) return extra;
    if (url === getCragApiUrl(SAMPLE_CRAG_ID)) {
      return Promise.resolve(jsonResponse(data));
    }
    if (imageFiles.some((file) => url === getCragImageUrl(SAMPLE_CRAG_ID, file))) {
      return Promise.resolve(okResponse('img'));
    }
    if (topoThumbFiles.some((file) => url === getCragTopoThumbUrl(SAMPLE_CRAG_ID, file))) {
      return Promise.resolve(okResponse('thumb'));
    }
    return Promise.reject(new Error(`unexpected fetch: ${url}`));
  });
  return fetched;
}

async function seedCachedJson(data: CragData = sampleCragData): Promise<void> {
  const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
  await cache.put(getCragApiUrl(SAMPLE_CRAG_ID), jsonResponse(data));
}

async function seedPack(
  data: CragData = sampleCragData,
  overrides: Partial<OfflineCragManifest> = {},
): Promise<void> {
  await seedCachedJson(data);
  await putOfflineManifest(manifest(overrides));
}

async function cachedJson(): Promise<CragData | undefined> {
  const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
  const cached = await cache.match(getCragApiUrl(SAMPLE_CRAG_ID));
  return cached ? ((await cached.json()) as CragData) : undefined;
}

function stubStoragePersist(): ReturnType<typeof vi.fn> {
  const persist = vi.fn(async () => true);
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { persist },
  });
  return persist;
}

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(getAccessToken).mockResolvedValue(null);
  Reflect.deleteProperty(navigator, 'storage');
  vi.restoreAllMocks();
});

describe('loadCragDataJson', () => {
  it('returns network JSON and fills route sector names', async () => {
    const remote = structuredClone(sampleCragData);
    remote.sectors[0].routes[0].sectorName = '';
    vi.mocked(fetch).mockResolvedValue(jsonResponse(remote));

    const { data, fromSavedCopy } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.name).toBe('Test Crag');
    expect(data.sectors[0].routes[0].sectorName).toBe('Main Wall');
    expect(fromSavedCopy).toBe(false);
    expect(fetch).toHaveBeenCalledWith(getCragApiUrl(SAMPLE_CRAG_ID), {
      cache: 'no-store',
    });
  });

  it('falls back to the offline pack when the network request fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack();
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));

    const { data, fromSavedCopy } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.name).toBe('Test Crag');
    expect(fromSavedCopy).toBe(true);
    expect(console.warn).toHaveBeenCalled();
  });

  it('falls back to the offline pack when the network response is not ok', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack();
    vi.mocked(fetch).mockResolvedValue(new Response('nope', { status: 503 }));

    const { data, fromSavedCopy } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.sectors).toHaveLength(2);
    expect(fromSavedCopy).toBe(true);
  });

  it('times out the network request when a pack is saved and opens the pack', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack();
    vi.mocked(fetch).mockImplementation((_input, init) =>
      init?.signal
        ? Promise.reject(new DOMException('timed out', 'TimeoutError'))
        : Promise.resolve(jsonResponse(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL + 1))),
    );

    const { data, fromSavedCopy } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.name).toBe('Test Crag');
    expect(fromSavedCopy).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('opens the pack when a token refresh outlasts the timeout', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack();
    const tokenRequested = deferred();
    vi.mocked(getAccessToken).mockImplementation(() => {
      tokenRequested.resolve();
      return new Promise(() => {});
    });
    useFakeTimeouts();

    const pending = loadCragDataJson(SAMPLE_CRAG_ID);
    await tokenRequested.promise;
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS);

    expect((await pending).data.name).toBe('Test Crag');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps reading a slow body once the headers arrive', async () => {
    await seedPack();
    const fresh = { ...structuredClone(sampleCragData), name: 'Fresh from server' };
    let sendBody = (): void => undefined;
    const headersSent = deferred();
    // Like a real fetch, an abort after the headers fails the body.
    vi.mocked(fetch).mockImplementation((_input, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
          sendBody = () => {
            controller.enqueue(new TextEncoder().encode(JSON.stringify(fresh)));
            controller.close();
          };
        },
      });
      headersSent.resolve();
      return Promise.resolve(
        new Response(body, { headers: { 'Content-Type': 'application/json' } }),
      );
    });
    useFakeTimeouts();

    const pending = loadCragDataJson(SAMPLE_CRAG_ID);
    await headersSent.promise;
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS * 2);
    sendBody();

    expect((await pending).data.name).toBe('Fresh from server');
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(false);
  });

  it('waits for a slow network when the saved pack is from another protocol', async () => {
    await seedPack(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL - 1), {
      protocolVersion: CRAG_DATA_PROTOCOL - 1,
    });
    vi.mocked(fetch).mockImplementation((_input, init) =>
      init?.signal
        ? Promise.reject(new DOMException('timed out', 'TimeoutError'))
        : Promise.resolve(jsonResponse(sampleCragData)),
    );

    const { data } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.protocolVersion).toBe(CRAG_DATA_PROTOCOL);
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal).toBeUndefined();
  });

  it('throws when the network fails and no pack is saved, without creating a cache', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const offline = new Error('offline');
    vi.mocked(fetch).mockRejectedValue(offline);

    const failure = loadCragDataJson(SAMPLE_CRAG_ID);
    await expect(failure).rejects.toThrow('Failed to load crag data');
    await expect(failure).rejects.toMatchObject({ cause: offline });
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
  });

  it('opens the saved pack when the server sends a newer protocol', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack();
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL + 1)),
    );

    const { data, fromSavedCopy } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.name).toBe('Test Crag');
    expect(fromSavedCopy).toBe(true);
  });

  it('asks for an app update when the server sends a newer protocol and no pack is saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL + 1)),
    );

    const failure = loadCragDataJson(SAMPLE_CRAG_ID);
    await expect(failure).rejects.toThrow(APP_UPDATE_NEEDED);
    await expect(failure).rejects.toMatchObject(APP_VERSION_ERROR);
  });

  it('keeps a pack from an older protocol and asks for a re-sync', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL - 1), {
      protocolVersion: CRAG_DATA_PROTOCOL - 1,
    });
    const offline = new Error('offline');
    vi.mocked(fetch).mockRejectedValue(offline);

    const failure = loadCragDataJson(SAMPLE_CRAG_ID);
    await expect(failure).rejects.toThrow(PACK_FROM_OLDER_APP);
    await expect(failure).rejects.toMatchObject({ ...APP_VERSION_ERROR, cause: offline });
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(true);
    expect((await cachedJson())?.protocolVersion).toBe(CRAG_DATA_PROTOCOL - 1);
  });

  it('asks for an app update, not a re-sync, when the server is newer and the pack older', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL - 1), {
      protocolVersion: CRAG_DATA_PROTOCOL - 1,
    });
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL + 1)),
    );

    await expect(loadCragDataJson(SAMPLE_CRAG_ID)).rejects.toThrow(APP_UPDATE_NEEDED);
  });

  it('keeps a pack without a protocol and asks for a re-sync', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack(withProtocol(sampleCragData, undefined));
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));

    await expect(loadCragDataJson(SAMPLE_CRAG_ID)).rejects.toThrow(PACK_FROM_OLDER_APP);
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(true);
  });

  it('returns current network data and leaves an older pack untouched', async () => {
    await seedPack(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL - 1), {
      protocolVersion: CRAG_DATA_PROTOCOL - 1,
    });
    vi.mocked(fetch).mockResolvedValue(jsonResponse(sampleCragData));

    const { data, fromSavedCopy } = await loadCragDataJson(SAMPLE_CRAG_ID);

    expect(data.protocolVersion).toBe(CRAG_DATA_PROTOCOL);
    expect(fromSavedCopy).toBe(false);
    expect((await cachedJson())?.protocolVersion).toBe(CRAG_DATA_PROTOCOL - 1);
  });
});

describe('isOfflineDataOutdated', () => {
  it('returns false when there is no manifest', async () => {
    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(false);
  });

  it('returns false while the browser is offline', async () => {
    await putOfflineManifest(manifest());
    setNavigatorOnLine(false);

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('treats a legacy pack with only a jsonChecksum as outdated', async () => {
    const legacy = { ...manifest({ contentHash: undefined }), jsonChecksum: 'abc' };
    await putOfflineManifest(legacy as OfflineCragManifest);

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('treats a legacy pack without protocolVersion as outdated', async () => {
    await putOfflineManifest(manifest({ protocolVersion: undefined }));

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('treats a pack with a mismatched protocolVersion as outdated', async () => {
    await putOfflineManifest(manifest({ protocolVersion: CRAG_DATA_PROTOCOL - 1 }));

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns true when the server hash differs', async () => {
    await putOfflineManifest(manifest({ contentHash: 'stale-hash' }));
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ contentHash: SERVER_HASH }));

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
  });

  it('returns false when the server hash matches, fetching only the hash', async () => {
    await putOfflineManifest(manifest());
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ contentHash: SERVER_HASH }));

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(false);
    expect(vi.mocked(fetch).mock.calls.map(([input]) => requestUrl(input))).toEqual([
      contentHashUrl,
    ]);
  });

  it('assumes up to date when the hash request fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await putOfflineManifest(manifest());
    vi.mocked(fetch).mockRejectedValue(new Error('timeout'));

    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(false);
    expect(console.warn).toHaveBeenCalled();
  });

  it('stops waiting for the hash on a weak signal and assumes up to date', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await putOfflineManifest(manifest());
    const requested = deferred();
    vi.mocked(fetch).mockImplementation((_input, init) => {
      requested.resolve();
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    });
    useFakeTimeouts();

    const pending = isOfflineDataOutdated(SAMPLE_CRAG_ID);
    await requested.promise;
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS);

    expect(await pending).toBe(false);
  });
});

describe('syncCragOffline', () => {
  it('saves the server JSON, a local GPX, and images on the first download', async () => {
    const persist = stubStoragePersist();
    const data = withHash(sampleCragData);
    const fetched = mockSyncFetches(data);

    await syncCragOffline(SAMPLE_CRAG_ID, () => {});

    const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    expect(await cachedJson()).toEqual(data);
    const gpx = await (await cache.match(getCragGpxUrl(SAMPLE_CRAG_ID)))?.text();
    expect(gpx).toContain('<gpx');
    expect(gpx).toContain('Test Crag');
    expect(fetched).not.toContain(getCragGpxUrl(SAMPLE_CRAG_ID));
    expect(fetched.filter((url) => url === getCragApiUrl(SAMPLE_CRAG_ID))).toHaveLength(1);
    expect(
      await cache.match(getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE)),
    ).toBeDefined();
    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(saved?.cragName).toBe('Test Crag');
    expect(saved?.imageFiles).toEqual([SAMPLE_IMAGE_FILE]);
    expect(saved?.contentHash).toBe(SERVER_HASH);
    expect(saved?.protocolVersion).toBe(CRAG_DATA_PROTOCOL);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('sends the sign-in token so an unpublished crag can be saved', async () => {
    vi.mocked(getAccessToken).mockResolvedValue('test-token');
    mockSyncFetches(withHash(sampleCragData));

    await syncCragOffline(SAMPLE_CRAG_ID, () => {});

    const apiCalls = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) => requestUrl(input) === getCragApiUrl(SAMPLE_CRAG_ID));
    expect(apiCalls).toHaveLength(1);
    expect(new Headers(apiCalls[0][1]?.headers).get('Authorization')).toBe('Bearer test-token');
  });

  it('saves no hash when the server sent none, so the pack reads as outdated', async () => {
    mockSyncFetches(withHash(sampleCragData, null));

    await syncCragOffline(SAMPLE_CRAG_ID, () => {});

    expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.contentHash).toBeUndefined();
    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
  });

  it('asks for an app update when the server sends a newer protocol', async () => {
    mockSyncFetches(withProtocol(sampleCragData, CRAG_DATA_PROTOCOL + 1));

    const failure = syncCragOffline(SAMPLE_CRAG_ID, () => {});
    await expect(failure).rejects.toThrow(APP_UPDATE_NEEDED);
    await expect(failure).rejects.toMatchObject(APP_VERSION_ERROR);
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(false);
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
  });

  it('refuses server JSON with a missing protocol version', async () => {
    mockSyncFetches(withProtocol(sampleCragData, undefined));

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).rejects.toThrow(
      'older format',
    );
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(false);
  });

  it('skips images whose hashed filenames are already in the manifest', async () => {
    mockSyncFetches(withHash(sampleCragData));
    await syncCragOffline(SAMPLE_CRAG_ID, () => {});

    const data = withHash(sampleCragData);
    data.sectors[0].images.push({ imageFile: NEW_IMAGE_FILE });
    const fetched = mockSyncFetches(data);
    await syncCragOffline(SAMPLE_CRAG_ID, () => {});

    expect(fetched).toContain(getCragApiUrl(SAMPLE_CRAG_ID));
    expect(fetched).toContain(getCragImageUrl(SAMPLE_CRAG_ID, NEW_IMAGE_FILE));
    expect(fetched).not.toContain(getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE));
  });

  it('deletes the cache when the first download fails', async () => {
    const persist = stubStoragePersist();
    const imageUrl = getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE);
    mockSyncFetches(withHash(sampleCragData), {
      extra: (url) => (url === imageUrl ? Promise.resolve(new Response('x', { status: 500 })) : null),
    });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).rejects.toThrow('(500)');

    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });

  it('runs a second download of the same crag only after the first fails', async () => {
    const imageUrl = getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE);
    let imageAttempts = 0;
    const fetched = mockSyncFetches(withHash(sampleCragData), {
      extra: (url) => {
        if (url !== imageUrl) return null;
        imageAttempts++;
        return Promise.resolve(
          imageAttempts === 1 ? new Response('x', { status: 500 }) : okResponse('img'),
        );
      },
    });

    const first = syncCragOffline(SAMPLE_CRAG_ID, () => {});
    const second = syncCragOffline(SAMPLE_CRAG_ID, () => {});

    await expect(first).rejects.toThrow('(500)');
    await second;
    const cragUrl = getCragApiUrl(SAMPLE_CRAG_ID);
    expect(fetched.filter((url) => url === cragUrl || url === imageUrl)).toEqual([
      cragUrl,
      imageUrl,
      cragUrl,
      imageUrl,
    ]);
    const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    expect(await cache.match(imageUrl)).toBeDefined();
    expect(await cachedJson()).toBeDefined();
    expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.imageFiles).toEqual([SAMPLE_IMAGE_FILE]);
  });

  it('keeps the previous JSON and manifest when an update fails', async () => {
    const previous = { ...structuredClone(sampleCragData), name: 'Old name' };
    await seedPack(previous, { contentHash: 'old-hash', imageFiles: [SAMPLE_IMAGE_FILE] });
    const data = withHash(sampleCragData);
    data.sectors[0].images.push({ imageFile: NEW_IMAGE_FILE });
    const newUrl = getCragImageUrl(SAMPLE_CRAG_ID, NEW_IMAGE_FILE);
    mockSyncFetches(data, {
      extra: (url) => (url === newUrl ? Promise.reject(new Error('image down')) : null),
    });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).rejects.toThrow('image down');

    expect((await cachedJson())?.name).toBe('Old name');
    expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.contentHash).toBe('old-hash');
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(true);
  });

  it('starts no new image fetch after the first failure', async () => {
    const data = withHash(sampleCragData);
    for (let i = 0; i < 10; i++) {
      data.sectors[0].images.push({ imageFile: `extra-${i}.jpg` });
    }
    const firstUrl = getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE);
    const fetched = mockSyncFetches(data, {
      extra: (url) => {
        if (url === getCragApiUrl(SAMPLE_CRAG_ID)) return null;
        if (url === firstUrl) return Promise.reject(new Error('image down'));
        return new Promise((resolve) => setTimeout(() => resolve(okResponse('img')), 10));
      },
    });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).rejects.toThrow('image down');

    const imageFetches = fetched.filter((url) => url !== getCragApiUrl(SAMPLE_CRAG_ID));
    expect(imageFetches).toHaveLength(4);
  });

  it('deletes cached images that were removed from crag data', async () => {
    const staleUrl = getCragImageUrl(SAMPLE_CRAG_ID, STALE_IMAGE_FILE);
    const keepUrl = getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE);
    const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    await cache.put(staleUrl, okResponse('stale'));
    await cache.put(keepUrl, okResponse('keep'));
    await putOfflineManifest(
      manifest({ imageFiles: [STALE_IMAGE_FILE, SAMPLE_IMAGE_FILE], contentHash: 'previous' }),
    );

    mockSyncFetches(withHash(sampleCragData));
    await syncCragOffline(SAMPLE_CRAG_ID, () => {});

    expect(await cache.match(staleUrl)).toBeUndefined();
    expect(await cache.match(keepUrl)).toBeDefined();
    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(saved?.imageFiles).toEqual([SAMPLE_IMAGE_FILE]);
  });

  it('keeps removed images while the old manifest still lists them', async () => {
    const staleUrl = getCragImageUrl(SAMPLE_CRAG_ID, STALE_IMAGE_FILE);
    const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    await cache.put(staleUrl, okResponse('stale'));
    await cache.put(getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE), okResponse('keep'));
    await putOfflineManifest(
      manifest({ imageFiles: [STALE_IMAGE_FILE, SAMPLE_IMAGE_FILE], contentHash: 'previous' }),
    );
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    mockSyncFetches(withHash(sampleCragData));
    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).rejects.toThrow('quota exceeded');

    expect(await cache.match(staleUrl)).toBeDefined();
    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(saved?.imageFiles).toEqual([STALE_IMAGE_FILE, SAMPLE_IMAGE_FILE]);
  });

  describe('gallery cover', () => {
    const COVER = `${'c'.repeat(64)}.webp`;
    const OTHER = `${'d'.repeat(64)}.webp`;
    const OLD_COVER = `${'e'.repeat(64)}.webp`;

    function withGallery(cover: string): CragData {
      const data = withHash(sampleCragData);
      data.images = [{ imageFile: OTHER }, { imageFile: cover, type: 'title' }];
      return data;
    }

    function serveThumbs(url: string): Promise<Response> | null {
      return [COVER, OTHER, OLD_COVER].some((file) => url === getCragGalleryThumbUrl(SAMPLE_CRAG_ID, file))
        ? Promise.resolve(okResponse('thumb'))
        : null;
    }

    it("saves the cover's thumbnail and no other gallery file", async () => {
      const fetched = mockSyncFetches(withGallery(COVER), { extra: serveThumbs });

      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
      expect(await cache.match(getCragGalleryThumbUrl(SAMPLE_CRAG_ID, COVER))).toBeDefined();
      expect(fetched).not.toContain(getCragGalleryThumbUrl(SAMPLE_CRAG_ID, OTHER));
      expect(fetched).not.toContain(getCragGalleryImageUrl(SAMPLE_CRAG_ID, COVER));
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.galleryThumbFiles).toEqual([COVER]);
    });

    it('swaps the saved thumbnail when the cover changes', async () => {
      const oldUrl = getCragGalleryThumbUrl(SAMPLE_CRAG_ID, OLD_COVER);
      const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
      await cache.put(oldUrl, okResponse('old'));
      await cache.put(getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE), okResponse('keep'));
      await putOfflineManifest(
        manifest({
          imageFiles: [SAMPLE_IMAGE_FILE],
          galleryThumbFiles: [OLD_COVER],
          contentHash: 'previous',
        }),
      );

      const fetched = mockSyncFetches(withGallery(COVER), { extra: serveThumbs });
      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(fetched).toContain(getCragGalleryThumbUrl(SAMPLE_CRAG_ID, COVER));
      expect(fetched).not.toContain(getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE));
      expect(await cache.match(oldUrl)).toBeUndefined();
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.galleryThumbFiles).toEqual([COVER]);
    });

    it('saves the pack without a missing cover thumbnail, then tries it again', async () => {
      const coverUrl = getCragGalleryThumbUrl(SAMPLE_CRAG_ID, COVER);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockSyncFetches(withGallery(COVER), {
        extra: (url) => (url === coverUrl ? Promise.resolve(new Response('nope', { status: 404 })) : null),
      });

      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(await cachedJson()).toBeDefined();
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.galleryThumbFiles).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(COVER), expect.any(Error));

      const fetched = mockSyncFetches(withGallery(COVER), { extra: serveThumbs });
      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(fetched).toContain(coverUrl);
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.galleryThumbFiles).toEqual([COVER]);
    });

    it('adds the cover to a pack saved before galleries existed', async () => {
      await putOfflineManifest(manifest({ imageFiles: [SAMPLE_IMAGE_FILE], contentHash: 'previous' }));

      const fetched = mockSyncFetches(withGallery(COVER), { extra: serveThumbs });
      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(fetched).toContain(getCragGalleryThumbUrl(SAMPLE_CRAG_ID, COVER));
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.galleryThumbFiles).toEqual([COVER]);
    });
  });

  describe('sector topo thumbnails', () => {
    const thumbUrl = getCragTopoThumbUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE);
    const staleThumbUrl = getCragTopoThumbUrl(SAMPLE_CRAG_ID, STALE_IMAGE_FILE);

    it('saves the thumbnail of each sector topo', async () => {
      mockSyncFetches(withHash(sampleCragData));

      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
      expect(await cache.match(thumbUrl)).toBeDefined();
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.topoThumbFiles).toEqual([SAMPLE_IMAGE_FILE]);
    });

    it('keeps a saved thumbnail and deletes the thumbnail of a removed topo', async () => {
      const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
      await cache.put(thumbUrl, okResponse('saved'));
      await cache.put(staleThumbUrl, okResponse('old'));
      await putOfflineManifest(
        manifest({
          imageFiles: [SAMPLE_IMAGE_FILE],
          topoThumbFiles: [STALE_IMAGE_FILE, SAMPLE_IMAGE_FILE],
          contentHash: 'previous',
        }),
      );

      const fetched = mockSyncFetches(withHash(sampleCragData));
      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(fetched).not.toContain(thumbUrl);
      expect(await cache.match(thumbUrl)).toBeDefined();
      expect(await cache.match(staleThumbUrl)).toBeUndefined();
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.topoThumbFiles).toEqual([SAMPLE_IMAGE_FILE]);
    });

    it('saves the pack without a missing thumbnail, then tries it again', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockSyncFetches(withHash(sampleCragData), {
        extra: (url) => (url === thumbUrl ? Promise.resolve(new Response('nope', { status: 404 })) : null),
      });

      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(await cachedJson()).toBeDefined();
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.topoThumbFiles).toEqual([]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`topo thumbnail "${SAMPLE_IMAGE_FILE}"`),
        expect.any(Error),
      );

      const fetched = mockSyncFetches(withHash(sampleCragData));
      await syncCragOffline(SAMPLE_CRAG_ID, () => {});

      expect(fetched).toContain(thumbUrl);
      expect((await getOfflineManifest(SAMPLE_CRAG_ID))?.topoThumbFiles).toEqual([SAMPLE_IMAGE_FILE]);
    });

    it('fetches at most four thumbnails at once and counts them in the progress', async () => {
      const data = withHash(sampleCragData);
      for (let i = 0; i < 10; i++) {
        data.sectors[0].images.push({ imageFile: `extra-${i}.jpg` });
      }
      const thumbUrls = new Set(
        collectCragTopoThumbFiles(data).map((file) => getCragTopoThumbUrl(SAMPLE_CRAG_ID, file)),
      );
      let inFlight = 0;
      let maxInFlight = 0;
      mockSyncFetches(data, {
        extra: (url) => {
          if (!thumbUrls.has(url)) return null;
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          return new Promise((resolve) =>
            setTimeout(() => {
              inFlight--;
              resolve(okResponse('thumb'));
            }, 5),
          );
        },
      });
      const progress: OfflineProgress[] = [];

      await syncCragOffline(SAMPLE_CRAG_ID, (next) => progress.push(next));

      expect(maxInFlight).toBe(4);
      const total = collectCragImageFiles(data).length + thumbUrls.size;
      expect(progress[0]).toMatchObject({ done: 0, total });
      expect(progress[progress.length - 1]).toMatchObject({ done: total, total });
    });
  });

  it('saves the hash once the tile pack is complete', async () => {
    const data = withHash(sampleCragData);
    data.opentopoTilePack = tilePack();
    mockSyncFetches(data, { extra: servePackZip({ '0/0/0.png': TILE_PNG }) });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).resolves.toEqual({
      mapTiles: 'complete',
    });

    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(saved?.contentHash).toBe(SERVER_HASH);
    expect(saved?.opentopoTilePack).toEqual(data.opentopoTilePack);
  });

  it('reports complete map tiles when the crag has no tile pack', async () => {
    mockSyncFetches(withHash(sampleCragData));

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).resolves.toEqual({
      mapTiles: 'complete',
    });
  });

  it('reports missing map tiles when the first download cannot fetch the tile pack', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = withHash(sampleCragData);
    data.opentopoTilePack = tilePack();
    mockSyncFetches(data, { extra: servePackZip(404) });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).resolves.toEqual({
      mapTiles: 'missing',
    });

    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(await cachedJson()).toEqual(data);
    expect(saved?.opentopoTilePack).toBeUndefined();
    expect(saved?.contentHash).toBeUndefined();
  });

  it('keeps the JSON/image pack when OpenTopo sync throws, but saves no hash so Update stays', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = withHash(sampleCragData);
    data.opentopoTilePack = tilePack();
    const previousPack = tilePack({ fetchedAt: 0 });
    await putOfflineManifest(
      manifest({
        imageFiles: [SAMPLE_IMAGE_FILE],
        contentHash: 'previous',
        opentopoTilePack: previousPack,
      }),
    );
    mockSyncFetches(data, { extra: servePackZip(503) });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).resolves.toEqual({
      mapTiles: 'previous',
    });

    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(await cachedJson()).toEqual(data);
    expect(saved?.imageFiles).toEqual([SAMPLE_IMAGE_FILE]);
    expect(saved?.contentHash).toBeUndefined();
    expect(saved?.opentopoTilePack).toEqual(previousPack);
    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
    expect(console.warn).toHaveBeenCalled();
  });

  it('saves no hash when only some tiles unpack, so Update stays', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = withHash(sampleCragData);
    data.opentopoTilePack = tilePack({ tileCount: 2 });
    mockSyncFetches(data, { extra: servePackZip({ '0/0/0.png': TILE_PNG }) });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).resolves.toEqual({
      mapTiles: 'partial',
    });

    const saved = await getOfflineManifest(SAMPLE_CRAG_ID);
    expect(saved?.opentopoTilePack?.tileCount).toBe(1);
    expect(saved?.contentHash).toBeUndefined();
    expect(await isOfflineDataOutdated(SAMPLE_CRAG_ID)).toBe(true);
  });

  it('still reports partial tiles when a retry of the same pack cannot download', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = withHash(sampleCragData);
    data.opentopoTilePack = tilePack({ tileCount: 2 });
    await putOfflineManifest(
      manifest({
        imageFiles: [SAMPLE_IMAGE_FILE],
        contentHash: undefined,
        opentopoTilePack: { ...data.opentopoTilePack, tileCount: 1 },
      }),
    );
    mockSyncFetches(data, { extra: servePackZip(503) });

    await expect(syncCragOffline(SAMPLE_CRAG_ID, () => {})).resolves.toEqual({
      mapTiles: 'partial',
    });
  });
});

describe('removeCragOffline and estimateCragOfflineSize', () => {
  it('returns undefined for an empty crag id', async () => {
    expect(await estimateCragOfflineSize('')).toBeUndefined();
  });

  it('returns 0 when the crag cache does not exist', async () => {
    expect(await estimateCragOfflineSize(SAMPLE_CRAG_ID)).toBe(0);
  });

  it('sums content-length headers and falls back to blob size', async () => {
    const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    await cache.put(
      'https://example.com/a',
      okResponse('abcd', { headers: { 'content-length': '4' } }),
    );
    await cache.put('https://example.com/b', okResponse('xyz'));

    expect(await estimateCragOfflineSize(SAMPLE_CRAG_ID)).toBe(4 + 3);
  });

  it('deletes the cache and manifest', async () => {
    mockSyncFetches(withHash(sampleCragData));
    await syncCragOffline(SAMPLE_CRAG_ID, () => {});
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(true);

    await removeCragOffline(SAMPLE_CRAG_ID);

    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(false);
    expect(await getOfflineManifest(SAMPLE_CRAG_ID)).toBeUndefined();
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
    expect(await estimateCragOfflineSize(SAMPLE_CRAG_ID)).toBe(0);
  });

  it('waits for a running download before it deletes the pack', async () => {
    const imageUrl = getCragImageUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE);
    const image = deferred<Response>();
    mockSyncFetches(withHash(sampleCragData), {
      extra: (url) => (url === imageUrl ? image.promise : null),
    });

    const download = syncCragOffline(SAMPLE_CRAG_ID, () => {});
    const removal = removeCragOffline(SAMPLE_CRAG_ID);
    image.resolve(okResponse('img'));
    await download;
    await removal;

    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(false);
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
  });
});

describe('pruneUnlistedPack', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const NOW = Date.UTC(2026, 11, 22);

  it('keeps a pack last synced 90 days ago, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack(sampleCragData, { lastSyncedAt: NOW - 90 * DAY_MS });

    expect(await pruneUnlistedPack(SAMPLE_CRAG_ID, NOW)).toBe(false);

    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(true);
    expect(await cachedJson()).toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Keeping its pack'));
  });

  it('removes a pack last synced more than 90 days ago, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const changed = vi.fn();
    window.addEventListener('offline-crags-changed', changed);
    await seedPack(sampleCragData, { lastSyncedAt: NOW - 90 * DAY_MS - 1 });

    try {
      expect(await pruneUnlistedPack(SAMPLE_CRAG_ID, NOW)).toBe(true);
    } finally {
      window.removeEventListener('offline-crags-changed', changed);
    }

    expect(await getOfflineManifest(SAMPLE_CRAG_ID)).toBeUndefined();
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Removed the offline pack'));
  });

  it('does nothing when no pack is saved', async () => {
    expect(await pruneUnlistedPack(SAMPLE_CRAG_ID, NOW)).toBe(false);
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
  });

  it('judges the pack that a running sync leaves', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedPack(withHash(sampleCragData), { lastSyncedAt: 1 });
    mockSyncFetches(withHash(sampleCragData));

    const sync = syncCragOffline(SAMPLE_CRAG_ID, () => {});
    const pruned = pruneUnlistedPack(SAMPLE_CRAG_ID);
    await sync;

    expect(await pruned).toBe(false);
    expect(await isCragOffline(SAMPLE_CRAG_ID)).toBe(true);
  });
});
