import { CRAG_DATA_PROTOCOL } from '@crag-to-all/shared-crag';
import { type Db, MongoClient } from '@crag-to-all/shared-firebase';
import type { GuidePdfStorage } from '@crag-to-all/shared-firebase/pdf';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureIndexes } from '../store';
import type { CragDocument, SectorDocument } from '../types';
import { syncExplorerGuidePdfs } from './guidePdfs';

const EARLIER = new Date('2026-11-01T10:00:00.000Z');
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 fake');

function guidePath(cragId: string): string {
  return `crags/${cragId}/${cragId}-guide.pdf`;
}

function topoPath(cragId: string, imageFile: string): string {
  return `crags/${cragId}/topo-images/${imageFile}`;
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

function sectorDoc(id: string, cragId: string, topo: string): SectorDocument {
  return {
    _id: id,
    cragId,
    name: id,
    nameKey: id,
    geo: null,
    routes: [],
    images: [{ imageFile: topo }],
    order: 0,
    version: 1,
    updatedAt: EARLIER,
  };
}

/** In-memory Storage with custom metadata, holding the given objects. */
function fakeStorage(files: Record<string, Buffer> = {}): GuidePdfStorage & { metadata: Map<string, Record<string, string>> } {
  const stored = new Map(Object.entries(files));
  const metadata = new Map<string, Record<string, string>>();
  return {
    metadata,
    downloadFile: async (path) => {
      const data = stored.get(path);
      if (!data) throw new Error(`No such object: ${path}`);
      return data;
    },
    getFileCustomMetadata: async (path) => (stored.has(path) ? (metadata.get(path) ?? {}) : null),
    uploadFile: async (path, data, _contentType, customMetadata) => {
      stored.set(path, Buffer.from(data));
      if (customMetadata) metadata.set(path, customMetadata);
    },
  };
}

describe('syncExplorerGuidePdfs', () => {
  let replSet: MongoMemoryReplSet | undefined;
  let client: MongoClient | undefined;
  let db!: Db;
  let jpeg!: Buffer;

  const crags = () => db.collection<CragDocument>('crags');
  const sectors = () => db.collection<SectorDocument>('sectors');
  const print = vi.fn(async (_html: string) => PDF_BYTES);

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db('crag-api-guide-pdfs-test');
    await ensureIndexes(db);
    jpeg = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#888' } }).jpeg().toBuffer();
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
    vi.spyOn(console, 'error').mockImplementation(() => {});
    print.mockClear();
    await crags().deleteMany({});
    await sectors().deleteMany({});
  });

  it('builds the guide of every explorer crag and leaves extracted crags to the extract', async () => {
    await crags().insertMany([cragDoc('alpha'), cragDoc('roshka', { source: 'external' })]);
    await sectors().insertMany([sectorDoc('a1', 'alpha', 'a.jpg'), sectorDoc('r1', 'roshka', 'r.jpg')]);
    const storage = fakeStorage({ [topoPath('alpha', 'a.jpg')]: jpeg, [topoPath('roshka', 'r.jpg')]: jpeg });

    const summary = await syncExplorerGuidePdfs(db, storage, undefined, print);

    expect(summary).toEqual({ built: 1, current: 0, failed: [] });
    expect(storage.metadata.has(guidePath('alpha'))).toBe(true);
    expect(storage.metadata.has(guidePath('roshka'))).toBe(false);
  });

  it('builds nothing when the stored guide is current', async () => {
    await crags().insertOne(cragDoc('alpha'));
    await sectors().insertOne(sectorDoc('a1', 'alpha', 'a.jpg'));
    const storage = fakeStorage({ [topoPath('alpha', 'a.jpg')]: jpeg });
    await syncExplorerGuidePdfs(db, storage, undefined, print);

    const summary = await syncExplorerGuidePdfs(db, storage, undefined, print);

    expect(summary).toEqual({ built: 0, current: 1, failed: [] });
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('builds only the crag it is asked for', async () => {
    await crags().insertMany([cragDoc('alpha'), cragDoc('beta')]);
    const storage = fakeStorage();

    const summary = await syncExplorerGuidePdfs(db, storage, 'beta', print);

    expect(summary).toEqual({ built: 1, current: 0, failed: [] });
    expect([...storage.metadata.keys()]).toEqual([guidePath('beta')]);
  });

  it('refuses a requested crag that is not an explorer crag', async () => {
    await crags().insertOne(cragDoc('roshka', { source: 'external' }));

    await expect(syncExplorerGuidePdfs(db, fakeStorage(), 'roshka', print)).rejects.toThrow(
      'Crag "roshka" was not found, or it is not an explorer crag',
    );
  });

  it('records a failed crag and goes on with the others', async () => {
    await crags().insertMany([cragDoc('alpha'), cragDoc('beta')]);
    await sectors().insertMany([sectorDoc('a1', 'alpha', 'missing.jpg'), sectorDoc('b1', 'beta', 'b.jpg')]);
    const storage = fakeStorage({ [topoPath('beta', 'b.jpg')]: jpeg });

    const summary = await syncExplorerGuidePdfs(db, storage, undefined, print);

    expect(summary).toEqual({ built: 1, current: 0, failed: ['alpha'] });
    expect(storage.metadata.has(guidePath('alpha'))).toBe(false);
  });
});
