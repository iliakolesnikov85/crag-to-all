import { CRAG_DATA_PROTOCOL, type OpenTopoTilePackInfo } from '@crag-to-all/shared-crag';
import { type Db, MongoClient, type OpenTopoPackStorage } from '@crag-to-all/shared-firebase';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureIndexes } from '../store';
import type { CragDocument, SectorDocument } from '../types';
import { syncExplorerTilePacks } from './opentopoTiles';

const EARLIER = new Date('2026-11-01T10:00:00.000Z');
const PNG = new Uint8Array([137, 80, 78, 71]);
const EAST_LON = 44.7;
const WEST_LON = -120;

function packPath(cragId: string): string {
  return `crags/${cragId}/tiles/opentopo/pack.zip`;
}

function cragDoc(id: string, overrides: Partial<CragDocument> = {}): CragDocument {
  return {
    _id: id,
    name: id,
    source: 'explorer',
    protocolVersion: CRAG_DATA_PROTOCOL,
    description: [],
    trails: [],
    markers: [],
    published: true,
    country: 'GE',
    version: 4,
    updatedAt: EARLIER,
    ...overrides,
  };
}

function sectorDoc(id: string, cragId: string, geo: SectorDocument['geo']): SectorDocument {
  return {
    _id: id,
    cragId,
    name: id,
    nameKey: id,
    geo,
    routes: [],
    images: [],
    order: 0,
    version: 1,
    updatedAt: EARLIER,
  };
}

function currentPack(): OpenTopoTilePackInfo {
  return {
    bbox: [42.4, 44.6, 42.6, 44.8],
    zoomMin: 10,
    zoomMax: 16,
    packVersion: 4,
    fetchedAt: 1,
    tileCount: 10,
    totalBytes: 100,
    archiveBytes: 200,
  };
}

/**
 * In-memory Storage. `files` maps each stored path to its size in bytes.
 * Uploads under a path in `failOn` throw.
 */
function fakeStorage(
  files: Record<string, number> = {},
  failOn?: string,
): OpenTopoPackStorage & { files: Map<string, number> } {
  const stored = new Map(Object.entries(files));
  return {
    files: stored,
    fileSize: async (path) => stored.get(path),
    uploadFile: async (path, data) => {
      if (failOn && path.startsWith(failOn)) throw new Error('upload refused');
      stored.set(path, data.length);
    },
    listFiles: async (prefix) =>
      [...stored.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length)),
    deleteFile: async (path) => {
      stored.delete(path);
    },
  };
}

/**
 * OpenTopoMap that serves tiles west of Greenwich and answers the others with
 * a Retry-After too long to wait for, so their crags fail without a delay.
 */
function westOnlyFetch() {
  return vi.fn(async (url: string) => {
    const match = /\/(\d+)\/(\d+)\/\d+\.png$/.exec(url);
    const west = match !== null && Number(match[2]) < 2 ** Number(match[1]) / 2;
    return west
      ? new Response(PNG, { status: 200 })
      : new Response(null, { status: 429, headers: { 'Retry-After': '3600' } });
  });
}

describe('syncExplorerTilePacks', () => {
  let replSet: MongoMemoryReplSet | undefined;
  let client: MongoClient | undefined;
  let db!: Db;

  const crags = () => db.collection<CragDocument>('crags');
  const sectors = () => db.collection<SectorDocument>('sectors');

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db('crag-api-tiles-test');
    await ensureIndexes(db);
  });

  afterAll(async () => {
    if (client) {
      try {
        await client.close();
      } catch (error) {
        console.error('Failed to close MongoDB test client:', error);
      }
    }
    if (replSet) {
      try {
        await replSet.stop();
      } catch (error) {
        console.error('Failed to stop MongoMemoryReplSet:', error);
      }
    }
  });

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { status: 200 })));
    await crags().deleteMany({});
    await sectors().deleteMany({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds a pack for a hidden explorer crag without changing its version', async () => {
    await crags().insertOne(cragDoc('roshka', { published: false }));
    await sectors().insertOne(sectorDoc('s1', 'roshka', { lat: 42.5, lon: 44.7 }));
    const storage = fakeStorage();

    const summary = await syncExplorerTilePacks(db, storage);

    expect(summary).toEqual({ built: 1, current: 0, skipped: 0, failed: [], notTried: 0 });
    expect(storage.files.has(packPath('roshka'))).toBe(true);
    const saved = await crags().findOne({ _id: 'roshka' });
    expect(saved?.opentopoTilePack).toMatchObject({ packVersion: 4, zoomMax: 16 });
    expect(saved?.version).toBe(4);
    expect(saved?.updatedAt).toEqual(EARLIER);
  });

  it('leaves an extracted crag to the pipeline', async () => {
    await crags().insertOne(cragDoc('extracted', { source: 'external', externalId: '17' }));
    await sectors().insertOne(sectorDoc('s1', 'extracted', { lat: 42.5, lon: 44.7 }));
    const storage = fakeStorage();

    const summary = await syncExplorerTilePacks(db, storage);

    expect(summary).toEqual({ built: 0, current: 0, skipped: 0, failed: [], notTried: 0 });
    expect(storage.files.size).toBe(0);
    expect((await crags().findOne({ _id: 'extracted' }))?.opentopoTilePack).toBeUndefined();
  });

  it('uses marker and trail points when sectors have no coordinates', async () => {
    await crags().insertOne(
      cragDoc('trails', { markers: [{ type: 'parking_space', info: '', geo: { lat: 42.5, lon: 44.7 } }] }),
    );
    await sectors().insertOne(sectorDoc('s1', 'trails', null));

    const summary = await syncExplorerTilePacks(db, fakeStorage());

    expect(summary.built).toBe(1);
  });

  it('skips a crag with no coordinates', async () => {
    await crags().insertOne(cragDoc('empty'));

    const summary = await syncExplorerTilePacks(db, fakeStorage());

    expect(summary).toEqual({ built: 0, current: 0, skipped: 1, failed: [], notTried: 0 });
  });

  it('keeps a current pack whose zip in Storage matches its metadata', async () => {
    await crags().insertOne(cragDoc('roshka', { opentopoTilePack: currentPack() }));
    await sectors().insertOne(sectorDoc('s1', 'roshka', { lat: 42.5, lon: 44.7 }));

    const summary = await syncExplorerTilePacks(db, fakeStorage({ [packPath('roshka')]: 200 }));

    expect(summary).toEqual({ built: 0, current: 1, skipped: 0, failed: [], notTried: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rebuilds a current pack whose zip in Storage is from another pack', async () => {
    await crags().insertOne(cragDoc('roshka', { opentopoTilePack: currentPack() }));
    await sectors().insertOne(sectorDoc('s1', 'roshka', { lat: 42.5, lon: 44.7 }));
    const storage = fakeStorage({ [packPath('roshka')]: 150 });

    const summary = await syncExplorerTilePacks(db, storage);

    expect(summary).toEqual({ built: 1, current: 0, skipped: 0, failed: [], notTried: 0 });
    const saved = await crags().findOne({ _id: 'roshka' });
    expect(saved?.opentopoTilePack?.archiveBytes).toBe(storage.files.get(packPath('roshka')));
  });

  it('saves the new pack when deleting old tile files fails', async () => {
    await crags().insertOne(cragDoc('roshka'));
    await sectors().insertOne(sectorDoc('s1', 'roshka', { lat: 42.5, lon: 44.7 }));
    const storage = fakeStorage({ 'crags/roshka/tiles/opentopo/16/1/2.png': 4 });
    storage.deleteFile = async () => {
      throw new Error('HTTP 503');
    };

    const summary = await syncExplorerTilePacks(db, storage);

    expect(summary).toEqual({ built: 1, current: 0, skipped: 0, failed: [], notTried: 0 });
    const saved = await crags().findOne({ _id: 'roshka' });
    expect(saved?.opentopoTilePack?.archiveBytes).toBe(storage.files.get(packPath('roshka')));
  });

  it('reports a failed crag and still builds the others', async () => {
    await crags().insertMany([cragDoc('broken'), cragDoc('roshka')]);
    await sectors().insertMany([
      sectorDoc('s1', 'broken', { lat: 41.5, lon: 44.7 }),
      sectorDoc('s2', 'roshka', { lat: 42.5, lon: 44.7 }),
    ]);
    const storage = fakeStorage({}, 'crags/broken/');

    const summary = await syncExplorerTilePacks(db, storage);

    expect(summary).toEqual({ built: 1, current: 0, skipped: 0, failed: ['broken'], notTried: 0 });
    expect((await crags().findOne({ _id: 'broken' }))?.opentopoTilePack).toBeUndefined();
    expect(storage.files.has(packPath('roshka'))).toBe(true);
  });

  it('stops after 3 crags in a row whose tiles OpenTopoMap does not deliver', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    await crags().insertMany(ids.map((id) => cragDoc(id)));
    await sectors().insertMany(ids.map((id) => sectorDoc(`s-${id}`, id, { lat: 42.5, lon: EAST_LON })));
    vi.stubGlobal('fetch', westOnlyFetch());

    const summary = await syncExplorerTilePacks(db, fakeStorage());

    expect(summary).toEqual({ built: 0, current: 0, skipped: 0, failed: ['a', 'b', 'c'], notTried: 2 });
  });

  it('keeps going when a built crag breaks the run of undelivered crags', async () => {
    const lonById: Record<string, number> = { a: EAST_LON, b: EAST_LON, c: WEST_LON, d: EAST_LON, e: EAST_LON };
    const ids = Object.keys(lonById);
    await crags().insertMany(ids.map((id) => cragDoc(id)));
    await sectors().insertMany(ids.map((id) => sectorDoc(`s-${id}`, id, { lat: 42.5, lon: lonById[id] })));
    vi.stubGlobal('fetch', westOnlyFetch());

    const summary = await syncExplorerTilePacks(db, fakeStorage());

    expect(summary).toEqual({ built: 1, current: 0, skipped: 0, failed: ['a', 'b', 'd', 'e'], notTried: 0 });
  });

  it('keeps going past crags that got tiles before one failed', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    await crags().insertMany(ids.map((id) => cragDoc(id)));
    await sectors().insertMany(ids.map((id) => sectorDoc(`s-${id}`, id, { lat: 42.5, lon: EAST_LON })));
    // Tiles go from z10 up, so each crag gets its lower zooms before z16 fails.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        /\/16\/\d+\/\d+\.png$/.test(url)
          ? new Response(null, { status: 429, headers: { 'Retry-After': '3600' } })
          : new Response(PNG, { status: 200 }),
      ),
    );

    const summary = await syncExplorerTilePacks(db, fakeStorage());

    expect(summary).toEqual({ built: 0, current: 0, skipped: 0, failed: ids, notTried: 0 });
  });

  it('syncs only the named crag, and refuses a crag that is not an explorer crag', async () => {
    await crags().insertMany([
      cragDoc('roshka'),
      cragDoc('other'),
      cragDoc('extracted', { source: 'external', externalId: '17' }),
    ]);
    await sectors().insertMany([
      sectorDoc('s1', 'roshka', { lat: 42.5, lon: 44.7 }),
      sectorDoc('s2', 'other', { lat: 41.5, lon: 44.7 }),
    ]);
    const storage = fakeStorage();

    expect((await syncExplorerTilePacks(db, storage, 'roshka')).built).toBe(1);
    expect([...storage.files.keys()]).toEqual([packPath('roshka')]);
    await expect(syncExplorerTilePacks(db, storage, 'extracted')).rejects.toThrow(/not an explorer crag/);
  });
});
