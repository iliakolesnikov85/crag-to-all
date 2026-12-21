import { CRAG_DATA_PROTOCOL } from '@crag-to-all/shared-crag';
import {
  type AscentDocument,
  BSON,
  type CragDocument,
  type Db,
  MongoClient,
  type RouteCommentDocument,
  type SectorDocument,
  type UserProfileDocument,
} from '@crag-to-all/shared-firebase';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureIndexes } from '../store';
import type { BackupStorage } from '../types';
import {
  backupStoragePath,
  createBackup,
  decodeBackup,
  encodeBackup,
  listBackups,
  parseBackupPath,
  pruneBackups,
  restoreAll,
  restoreCrag,
  selectExpiredBackups,
  summarizeRestore,
  type MongoBackup,
} from './backup';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-01T21:00:00.000Z');
const EARLIER = new Date('2026-11-01T10:00:00.000Z');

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
    version: 3,
    updatedAt: EARLIER,
    ...overrides,
  };
}

function sectorDoc(id: string, cragId: string, overrides: Partial<SectorDocument> = {}): SectorDocument {
  return {
    _id: id,
    cragId,
    name: id,
    nameKey: id,
    geo: null,
    routes: [],
    images: [],
    order: 0,
    version: 2,
    updatedAt: EARLIER,
    ...overrides,
  };
}

function ascentDoc(fields: Partial<AscentDocument> = {}): AscentDocument & { _id: BSON.ObjectId } {
  return {
    _id: new BSON.ObjectId(),
    uid: 'climber',
    cragId: 'roshka',
    routeId: 'route-1',
    routeExternalId: 'ext-1',
    route: { name: 'Classic', grade: '6a', sectorName: 'r1', cragName: 'roshka' },
    date: '2026-06-01',
    type: 'flash',
    gradeOpinion: '6a',
    createdAt: EARLIER,
    updatedAt: EARLIER,
    ...fields,
  };
}

function commentDoc(fields: Partial<RouteCommentDocument> = {}): RouteCommentDocument & { _id: BSON.ObjectId } {
  return {
    _id: new BSON.ObjectId(),
    uid: 'climber',
    cragId: 'roshka',
    routeId: 'route-1',
    comment: 'Loose block',
    createdAt: EARLIER,
    updatedAt: EARLIER,
    ...fields,
  };
}

function profileDoc(fields: Partial<UserProfileDocument> = {}): UserProfileDocument {
  return { _id: 'climber', name: 'Clara Climber', createdAt: EARLIER, updatedAt: EARLIER, ...fields };
}

function memoryStorage(): BackupStorage & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    async upload(path, data) {
      files.set(path, data);
    },
    async list(prefix) {
      const folder = `${prefix.replace(/\/+$/, '')}/`;
      return [...files.keys()].filter((path) => path.startsWith(folder));
    },
    async download(path) {
      const data = files.get(path);
      if (!data) throw new Error(`No file at ${path}`);
      return data;
    },
    async remove(path) {
      files.delete(path);
    },
  };
}

function pathDaysAgo(days: number): string {
  return backupStoragePath(new Date(NOW.getTime() - days * DAY_MS));
}

describe('backup file names', () => {
  it('stamps the UTC time and parses it back', () => {
    const path = backupStoragePath(NOW);
    expect(path).toBe('backups/mongo/2026-12-01T21-00-00Z.json.gz');
    expect(parseBackupPath(path)).toEqual(NOW);
  });

  it('rejects any path that is not a backup file name', () => {
    for (const path of [
      'crags/roshka/2026-12-01T21-00-00Z.json.gz',
      'backups/mongo/../2026-12-01T21-00-00Z.json.gz',
      'backups/mongo/2026-02-31T00-00-00Z.json.gz',
      'backups/mongo/2026-12-01T21-00-00.json.gz',
      'backups/mongo/2026-12-01T21-00-00Z.json.gz.tmp',
      'backups/mongo/notes.txt',
    ]) {
      expect(parseBackupPath(path), path).toBeNull();
    }
  });
});

describe('selectExpiredBackups', () => {
  const newestTen = Array.from({ length: 10 }, (_, day) => pathDaysAgo(day));

  it('keeps a file inside 92 days and drops one past it', () => {
    const kept = pathDaysAgo(91);
    const dropped = pathDaysAgo(93);
    expect(selectExpiredBackups([dropped, ...newestTen, kept], NOW)).toEqual([dropped]);
  });

  it('keeps the newest 10 files even when every file is old', () => {
    const old = Array.from({ length: 11 }, (_, index) => pathDaysAgo(100 + index));
    expect(selectExpiredBackups(old, NOW)).toEqual([pathDaysAgo(110)]);
  });

  it('never selects a name it cannot parse', () => {
    const old = Array.from({ length: 11 }, (_, index) => pathDaysAgo(100 + index));
    const result = selectExpiredBackups([...old, 'backups/mongo/notes.txt'], NOW);
    expect(result).toEqual([pathDaysAgo(110)]);
  });

  it('prunes only expired files from storage, and lists the rest newest first', async () => {
    const storage = memoryStorage();
    const expired = pathDaysAgo(120);
    for (const path of [expired, ...newestTen, 'backups/mongo/notes.txt']) {
      await storage.upload(path, Buffer.from('x'));
    }
    expect(await pruneBackups(storage, NOW)).toEqual({ deleted: [expired], failed: [] });
    expect(storage.files.has('backups/mongo/notes.txt')).toBe(true);
    expect(await listBackups(storage)).toEqual(newestTen);
  });

  it('tries every expired file and reports the ones it could not delete', async () => {
    const storage = memoryStorage();
    const stuck = pathDaysAgo(120);
    const expired = pathDaysAgo(130);
    for (const path of [stuck, expired, ...newestTen]) {
      await storage.upload(path, Buffer.from('x'));
    }
    const remove = storage.remove;
    storage.remove = async (path) => {
      if (path === stuck) throw new Error('permission denied');
      await remove(path);
    };

    expect(await pruneBackups(storage, NOW)).toEqual({
      deleted: [expired],
      failed: [{ path: stuck, reason: 'permission denied' }],
    });
    expect(storage.files.has(expired)).toBe(false);
  });
});

describe('encodeBackup and decodeBackup', () => {
  function sampleBackup(): MongoBackup {
    return {
      format: 1,
      createdAt: NOW,
      db: 'crag-to-all',
      crags: [cragDoc('roshka')],
      sectors: [sectorDoc('wall', 'roshka')],
      members: [{ _id: new BSON.ObjectId(), cragId: 'roshka', userId: 'owner-a', role: 'owner' }],
    };
  }

  it('round-trips dates and member ids through gzip and Extended JSON', () => {
    const backup = sampleBackup();
    const decoded = decodeBackup(encodeBackup(backup));
    expect(decoded.createdAt).toBeInstanceOf(Date);
    expect(decoded.createdAt).toEqual(NOW);
    expect(decoded.crags[0].updatedAt).toEqual(EARLIER);
    expect(decoded.sectors[0].updatedAt).toEqual(EARLIER);
    expect(String(decoded.members[0]._id)).toBe(String(backup.members[0]._id));
    expect(decoded).toEqual(backup);
  });

  it('rejects another format', () => {
    const other = { ...sampleBackup(), format: 2 } as unknown as MongoBackup;
    expect(() => decodeBackup(encodeBackup(other))).toThrow(/format 1/);
  });

  it('rejects a file that is not gzip', () => {
    expect(() => decodeBackup(Buffer.from('not gzip'))).toThrow(/gzip/);
  });

  it('round-trips ascents, comments, and profiles, and reads a file without them', () => {
    const backup = {
      ...sampleBackup(),
      ascents: [ascentDoc()],
      routeComments: [commentDoc()],
      userProfiles: [profileDoc(), profileDoc({ _id: 'nameless', name: null })],
    };
    const decoded = decodeBackup(encodeBackup(backup));
    expect(decoded).toEqual(backup);
    expect(decoded.ascents?.[0].createdAt).toEqual(EARLIER);
    expect(String(decoded.routeComments?.[0]._id)).toBe(String(backup.routeComments[0]._id));

    const older = decodeBackup(encodeBackup(sampleBackup()));
    expect(older).not.toHaveProperty('ascents');
    expect(older).not.toHaveProperty('routeComments');
    expect(older).not.toHaveProperty('userProfiles');
  });

  it('rejects an ascent or a comment without a user, crag, or route', () => {
    const noUser = { ...sampleBackup(), ascents: [ascentDoc({ uid: undefined })] };
    expect(() => decodeBackup(encodeBackup(noUser))).toThrow(/ascents\[0\]/);
    const noRoute = { ...sampleBackup(), routeComments: [commentDoc({ routeId: undefined })] };
    expect(() => decodeBackup(encodeBackup(noRoute))).toThrow(/routeComments\[0\]/);
  });

  it('rejects a profile without a uid or with a name that is not text', () => {
    const noUid = { ...sampleBackup(), userProfiles: [profileDoc({ _id: undefined })] };
    expect(() => decodeBackup(encodeBackup(noUid))).toThrow(/userProfiles\[0\]/);
    const badName = { ...sampleBackup(), userProfiles: [{ ...profileDoc(), name: 42 as unknown as string }] };
    expect(() => decodeBackup(encodeBackup(badName))).toThrow(/userProfiles\[0\]/);
  });

  it('rejects a sector without a crag id', () => {
    const broken = sampleBackup();
    (broken.sectors[0] as Partial<SectorDocument>).cragId = undefined;
    expect(() => decodeBackup(encodeBackup(broken))).toThrow(/sectors\[0\]/);
  });

  it.each([NaN, Infinity, 2.5, 0, -1])('rejects a version of %s, which no save could match', (version) => {
    const badSector = sampleBackup();
    badSector.sectors[0].version = version;
    expect(() => decodeBackup(encodeBackup(badSector))).toThrow(/sectors\[0\]/);

    const badCrag = sampleBackup();
    badCrag.crags[0].version = version;
    expect(() => decodeBackup(encodeBackup(badCrag))).toThrow(/crags\[0\]/);
  });
});

describe('backup and restore in MongoDB', () => {
  let replSet: MongoMemoryReplSet | undefined;
  let client: MongoClient | undefined;
  let db!: Db;
  let storage: ReturnType<typeof memoryStorage>;

  const crags = () => db.collection<CragDocument>('crags');
  const sectors = () => db.collection<SectorDocument>('sectors');
  const members = () => db.collection('crag_members');
  const ascents = () => db.collection<AscentDocument>('ascents');
  const comments = () => db.collection<RouteCommentDocument>('route_comments');
  const profiles = () => db.collection<UserProfileDocument>('user_profiles');

  async function takeBackup(): Promise<MongoBackup> {
    const { path } = await createBackup(db, storage, EARLIER);
    return decodeBackup(await storage.download(path));
  }

  beforeAll(async () => {
    // Transactions and snapshot reads require a replica set. A one-node set is enough.
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db('crag-api-backup-test');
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
    storage = memoryStorage();
    await crags().deleteMany({});
    await sectors().deleteMany({});
    await members().deleteMany({});
    await ascents().deleteMany({});
    await comments().deleteMany({});
    await profiles().deleteMany({});
    await crags().insertMany([cragDoc('roshka'), cragDoc('other')]);
    await sectors().insertMany([
      sectorDoc('r1', 'roshka'),
      sectorDoc('r2', 'roshka', { order: 1 }),
      sectorDoc('o1', 'other'),
    ]);
    await members().insertMany([
      { cragId: 'roshka', userId: 'owner-a', role: 'owner' },
      { cragId: 'other', userId: 'owner-b', role: 'owner' },
    ]);
  });

  it('writes one file with every collection', async () => {
    const result = await createBackup(db, storage, NOW);
    expect(result).toEqual({
      path: 'backups/mongo/2026-12-01T21-00-00Z.json.gz',
      counts: { crags: 2, sectors: 3, members: 2, ascents: 0, routeComments: 0, userProfiles: 0 },
    });
    const backup = decodeBackup(await storage.download(result.path));
    expect(backup.db).toBe('crag-api-backup-test');
    expect(backup.crags.map((doc) => doc._id).sort()).toEqual(['other', 'roshka']);
  });

  it('refuses to save a backup of a database with no crags', async () => {
    await crags().deleteMany({});
    await expect(createBackup(db, storage, NOW)).rejects.toThrow(/no crags/);
    expect(storage.files.size).toBe(0);
  });

  it('refuses to save a backup that a restore would reject, and names the document', async () => {
    await sectors().insertOne(sectorDoc('hand-edited', 'roshka', { version: 0 }));
    await expect(createBackup(db, storage, NOW)).rejects.toThrow(
      /sectors\[\d+\] \(_id "hand-edited"\).*Nothing was saved/,
    );
    expect(storage.files.size).toBe(0);
  });

  it('refuses to save a backup with a member row that has no user id', async () => {
    await members().insertOne({ cragId: 'roshka', role: 'admin' });
    await expect(createBackup(db, storage, NOW)).rejects.toThrow(/members\[\d+\].*Nothing was saved/);
    expect(storage.files.size).toBe(0);
  });

  it('restores the whole database and drops crags added after the backup', async () => {
    const backup = await takeBackup();
    await crags().insertOne(cragDoc('added'));
    await crags().updateOne({ _id: 'roshka' }, { $set: { name: 'Edited' }, $inc: { version: 5 } });
    await sectors().deleteOne({ _id: 'r1' });
    await members().deleteMany({});

    expect(await restoreAll(db, backup, NOW)).toEqual({
      crags: 2,
      sectors: 3,
      members: 2,
      ascents: 0,
      routeComments: 0,
      userProfiles: 0,
    });

    const roshka = await crags().findOne({ _id: 'roshka' });
    expect(roshka?.name).toBe('roshka');
    expect(roshka?.version).toBe(NOW.getTime());
    expect(roshka?.updatedAt).toEqual(NOW);
    expect(await crags().countDocuments({ _id: 'added' })).toBe(0);
    expect(await sectors().countDocuments({ _id: 'r1' })).toBe(1);
    expect(await members().countDocuments()).toBe(2);
  });

  it('keeps the indexes and leaves no staging collections after a full restore', async () => {
    const backup = await takeBackup();
    const indexNames = async (name: string) =>
      (await db.collection(name).indexes()).map((index) => index.name).sort();
    const before = {
      crags: await indexNames('crags'),
      sectors: await indexNames('sectors'),
      members: await indexNames('crag_members'),
    };

    await restoreAll(db, backup, NOW);

    expect(await indexNames('crags')).toEqual(before.crags);
    expect(await indexNames('sectors')).toEqual(before.sectors);
    expect(await indexNames('crag_members')).toEqual(before.members);
    expect(before.sectors).toContain('cragId_1_nameKey_1');
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names.filter((name) => name.endsWith('_restore'))).toEqual([]);
  });

  it('creates the indexes when restoring into an empty database', async () => {
    const backup = await takeBackup();
    const empty = client.db('crag-api-backup-test-empty');
    const indexNames = async (target: Db, name: string) =>
      (await target.collection(name).indexes()).map((index) => index.name).sort();
    try {
      await restoreAll(empty, backup, NOW);

      for (const name of ['crags', 'sectors', 'crag_members', 'ascents', 'route_comments']) {
        expect(await indexNames(empty, name)).toEqual(await indexNames(db, name));
      }
      expect(await indexNames(empty, 'sectors')).toContain('cragId_1_nameKey_1');
      expect(await empty.collection('sectors').countDocuments()).toBe(3);
    } finally {
      await empty.dropDatabase();
    }
  });

  it('changes nothing when the backup breaks a unique index', async () => {
    const backup = await takeBackup();
    backup.sectors.push(sectorDoc('r1-copy', 'roshka', { nameKey: 'r1' }));
    await crags().insertOne(cragDoc('added'));

    await expect(restoreAll(db, backup, NOW)).rejects.toThrow(/duplicate key/i);

    expect(await crags().countDocuments({ _id: 'added' })).toBe(1);
    expect((await crags().findOne({ _id: 'roshka' }))?.version).toBe(3);
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names.filter((name) => name.endsWith('_restore'))).toEqual([]);
  });

  it('refuses a full restore from a backup with no crags', async () => {
    const empty: MongoBackup = { ...(await takeBackup()), crags: [], sectors: [], members: [] };
    await expect(restoreAll(db, empty, NOW)).rejects.toThrow(/no crags/);
    expect(await crags().countDocuments()).toBe(2);
  });

  it('restores one crag and leaves the other crag alone', async () => {
    const backup = await takeBackup();
    const ownerBefore = await members().findOne({ cragId: 'roshka' });
    await crags().updateOne({ _id: 'roshka' }, { $set: { name: 'Edited' }, $inc: { version: 1 } });
    await sectors().insertOne(sectorDoc('r3', 'roshka', { order: 2 }));
    await members().deleteMany({ cragId: 'roshka' });
    await crags().updateOne({ _id: 'other' }, { $set: { name: 'Other edited' } });
    await sectors().insertOne(sectorDoc('o2', 'other', { order: 1 }));

    const restored = await restoreCrag(db, backup, 'roshka', NOW);
    expect(restored).toEqual({ source: 'explorer', counts: { crags: 1, sectors: 2, members: 1 } });

    const roshka = await crags().findOne({ _id: 'roshka' });
    expect(roshka?.name).toBe('roshka');
    expect(roshka?.updatedAt).toEqual(NOW);
    const roshkaSectors = await sectors().find({ cragId: 'roshka' }).sort({ _id: 1 }).toArray();
    expect(roshkaSectors.map((doc) => doc._id)).toEqual(['r1', 'r2']);
    const owner = await members().findOne({ cragId: 'roshka' });
    expect(String(owner?._id)).toBe(String(ownerBefore?._id));

    expect((await crags().findOne({ _id: 'other' }))?.name).toBe('Other edited');
    expect(await sectors().countDocuments({ cragId: 'other' })).toBe(2);
    expect(await members().countDocuments({ cragId: 'other' })).toBe(1);
  });

  it('sets restored versions to the restore time in milliseconds', async () => {
    const backup = await takeBackup();
    await crags().updateOne({ _id: 'roshka' }, { $set: { version: 7 } });
    await sectors().updateOne({ _id: 'r1' }, { $set: { version: 1 } });

    await restoreCrag(db, backup, 'roshka', NOW);

    expect((await crags().findOne({ _id: 'roshka' }))?.version).toBe(NOW.getTime());
    const r1 = await sectors().findOne({ _id: 'r1' });
    expect(r1?.version).toBe(NOW.getTime());
    expect(r1?.updatedAt).toEqual(NOW);
  });

  it('sets a restored version above a stored one that is past the restore time', async () => {
    const backup = await takeBackup();
    await crags().updateOne({ _id: 'roshka' }, { $set: { version: NOW.getTime() + 5 } });

    await restoreCrag(db, backup, 'roshka', NOW);

    expect((await crags().findOne({ _id: 'roshka' }))?.version).toBe(NOW.getTime() + 6);
  });

  it('brings back a deleted crag with a version no earlier tab can hold', async () => {
    const backup = await takeBackup();
    // Two saves after the backup: an open tab may hold version 4 or 5.
    await crags().updateOne({ _id: 'roshka' }, { $inc: { version: 2 } });
    await sectors().deleteMany({ cragId: 'roshka' });
    await members().deleteMany({ cragId: 'roshka' });
    await crags().deleteOne({ _id: 'roshka' });

    await restoreCrag(db, backup, 'roshka', NOW);

    expect((await crags().findOne({ _id: 'roshka' }))?.version).toBe(NOW.getTime());
    expect(await sectors().countDocuments({ cragId: 'roshka' })).toBe(2);
    expect(await members().countDocuments({ cragId: 'roshka' })).toBe(1);
  });

  it('writes nothing when the crag is not in the file', async () => {
    const backup = await takeBackup();
    await expect(restoreCrag(db, backup, 'missing', NOW)).rejects.toThrow(/not in this backup/);
    expect(await crags().countDocuments()).toBe(2);
    expect(await crags().countDocuments({ _id: 'missing' })).toBe(0);
  });

  it('changes nothing when a backed-up sector id now belongs to another crag', async () => {
    const backup = await takeBackup();
    await crags().updateOne({ _id: 'roshka' }, { $set: { name: 'Edited' } });
    await sectors().updateOne({ _id: 'r1' }, { $set: { cragId: 'other' } });

    await expect(restoreCrag(db, backup, 'roshka', NOW)).rejects.toThrow(/duplicate key/i);

    expect((await crags().findOne({ _id: 'roshka' }))?.name).toBe('Edited');
    expect(await sectors().countDocuments({ cragId: 'roshka' })).toBe(1);
    expect(await members().countDocuments({ cragId: 'roshka' })).toBe(1);
  });

  it('summarizes the file and the database for one crag or for all', async () => {
    const backup = await takeBackup();
    await sectors().insertOne(sectorDoc('r3', 'roshka', { order: 2 }));

    expect(await summarizeRestore(db, backup, 'roshka')).toEqual({
      inFile: { crags: 1, sectors: 2, members: 1 },
      current: { crags: 1, sectors: 3, members: 1 },
    });
    expect(await summarizeRestore(db, backup)).toEqual({
      inFile: { crags: 2, sectors: 3, members: 2, ascents: 0, routeComments: 0, userProfiles: 0 },
      current: { crags: 2, sectors: 4, members: 2, ascents: 0, routeComments: 0, userProfiles: 0 },
    });
  });

  it('leaves out the database ascents and comments that a file without them would not replace', async () => {
    const { routeComments: _comments, userProfiles: _profiles, ...older } = await takeBackup();
    await comments().insertOne(commentDoc());

    expect(await summarizeRestore(db, older)).toEqual({
      inFile: { crags: 2, sectors: 3, members: 2, ascents: 0 },
      current: { crags: 2, sectors: 3, members: 2, ascents: 0 },
    });
  });

  it('backs up ascents, comments, and profiles, and a full restore brings them back', async () => {
    const kept = ascentDoc();
    const note = commentDoc();
    const profile = profileDoc();
    await ascents().insertOne(kept);
    await comments().insertOne(note);
    await profiles().insertOne(profile);
    const backup = await takeBackup();
    await ascents().deleteMany({});
    await ascents().insertOne(ascentDoc({ uid: 'later' }));
    await comments().deleteMany({});
    await profiles().updateOne({ _id: 'climber' }, { $set: { name: 'Renamed later' } });

    expect(await restoreAll(db, backup, NOW)).toEqual({
      crags: 2,
      sectors: 3,
      members: 2,
      ascents: 1,
      routeComments: 1,
      userProfiles: 1,
    });
    expect(await ascents().find().toArray()).toEqual([kept]);
    expect(await comments().find().toArray()).toEqual([note]);
    expect(await profiles().find().toArray()).toEqual([profile]);
  });

  it('leaves ascents, comments, and profiles alone in a full restore from a file without them', async () => {
    const { ascents: _ascents, routeComments: _comments, userProfiles: _profiles, ...older } = await takeBackup();
    await ascents().insertOne(ascentDoc());
    await comments().insertOne(commentDoc());
    await profiles().insertOne(profileDoc());

    expect(await restoreAll(db, older, NOW)).toEqual({ crags: 2, sectors: 3, members: 2 });
    expect(await ascents().countDocuments()).toBe(1);
    expect(await comments().countDocuments()).toBe(1);
    expect(await profiles().countDocuments()).toBe(1);
  });

  it('leaves ascents, comments, and profiles alone in a crag restore', async () => {
    const backup = await takeBackup();
    await ascents().insertOne(ascentDoc());
    await comments().insertOne(commentDoc());
    await profiles().insertOne(profileDoc());

    await restoreCrag(db, backup, 'roshka', NOW);

    expect(await ascents().countDocuments({ cragId: 'roshka' })).toBe(1);
    expect(await comments().countDocuments({ cragId: 'roshka' })).toBe(1);
    expect(await profiles().countDocuments()).toBe(1);
  });
});
