import { gunzipSync, gzipSync } from 'node:zlib';
import {
  type AscentDocument,
  BSON,
  type ClientSession,
  type CragDocument,
  type CragMemberDocument,
  type Db,
  type Document,
  type RouteCommentDocument,
  type SectorDocument,
  type UserProfileDocument,
  type WithId,
} from '@crag-to-all/shared-firebase';
import {
  ascentsCol,
  cragsCol,
  ensureIndexes,
  membersCol,
  routeCommentsCol,
  sectorsCol,
  userProfilesCol,
} from '../store/collections';
import type { BackupStorage } from '../types';

const BACKUP_FOLDER = 'backups/mongo';
const BACKUP_FORMAT = 1;
/** The longest any three calendar months can be, so every file lives at least 3 months. */
const RETENTION_DAYS = 92;
/** Never deleted, however old, so a long gap between runs still leaves backups. */
const KEEP_NEWEST = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
/** `backups/mongo/2026-12-01T21-00-00Z.json.gz`, in UTC. */
const BACKUP_PATH_PATTERN =
  /^backups\/mongo\/(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.json\.gz$/;
/** A full restore fills `crags_restore`, then renames it over `crags`, and so on. */
const STAGING_SUFFIX = '_restore';

type BackupMember = WithId<CragMemberDocument>;
type BackupAscent = WithId<AscentDocument>;
type BackupRouteComment = WithId<RouteCommentDocument>;

/** One live collection and the documents that replace everything in it. */
interface Replacement {
  name: string;
  docs: readonly Document[];
}

interface VersionedDocument {
  _id: string;
  version: number;
  updatedAt: Date;
}

interface DatedPath {
  path: string;
  time: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A whole version from 1. NaN or a fraction would survive the restamp and block every later save. */
function isVersioned(doc: Record<string, unknown>): boolean {
  return (
    typeof doc._id === 'string' &&
    Number.isSafeInteger(doc.version) &&
    (doc.version as number) >= 1
  );
}

function isSector(doc: Record<string, unknown>): boolean {
  return isVersioned(doc) && typeof doc.cragId === 'string';
}

function isMember(doc: Record<string, unknown>): boolean {
  return typeof doc.cragId === 'string' && typeof doc.userId === 'string';
}

/** A user's public profile, keyed by their uid. */
function isUserProfile(doc: Record<string, unknown>): boolean {
  return typeof doc._id === 'string' && (doc.name === null || typeof doc.name === 'string');
}

/** An ascent or a route comment: a user's entry on a route. */
function isUserEntry(doc: Record<string, unknown>): boolean {
  return typeof doc.uid === 'string' && typeof doc.cragId === 'string' && typeof doc.routeId === 'string';
}

function readList(
  backup: Record<string, unknown>,
  key: string,
  isValid: (doc: Record<string, unknown>) => boolean,
): unknown[] {
  const value = backup[key];
  if (!Array.isArray(value)) {
    throw new Error(`The backup has no ${key} list.`);
  }
  value.forEach((doc: unknown, index) => {
    if (!isRecord(doc) || !isValid(doc)) {
      // The id lets someone find and fix the document in MongoDB.
      const id = isRecord(doc) && doc._id != null ? ` (_id "${String(doc._id)}")` : '';
      throw new Error(`The backup's ${key}[${index}]${id} is not a valid document.`);
    }
  });
  return value;
}

/** Absent in a file written before the collection was backed up. */
function readOptionalList(
  backup: Record<string, unknown>,
  key: string,
  isValid: (doc: Record<string, unknown>) => boolean,
): unknown[] | undefined {
  return backup[key] === undefined ? undefined : readList(backup, key, isValid);
}

function datedNewestFirst(paths: readonly string[]): DatedPath[] {
  return paths
    .flatMap((path) => {
      const date = parseBackupPath(path);
      return date ? [{ path, time: date.getTime() }] : [];
    })
    .sort((a, b) => b.time - a.time);
}

/** User entries count only for the whole database: a crag restore leaves them alone. */
function countBackup(backup: BackupLists, cragId?: string): BackupCounts {
  const inScope = (id: string) => cragId === undefined || id === cragId;
  return {
    crags: backup.crags.filter((doc) => inScope(doc._id)).length,
    sectors: backup.sectors.filter((doc) => inScope(doc.cragId)).length,
    members: backup.members.filter((doc) => inScope(doc.cragId)).length,
    ...(cragId === undefined && backup.ascents ? { ascents: backup.ascents.length } : {}),
    ...(cragId === undefined && backup.routeComments ? { routeComments: backup.routeComments.length } : {}),
    ...(cragId === undefined && backup.userProfiles ? { userProfiles: backup.userProfiles.length } : {}),
  };
}

function versionsById(docs: readonly { _id: string; version: number }[]): Map<string, number> {
  return new Map(docs.map((doc) => [doc._id, doc.version]));
}

/**
 * A restored copy counts as a new edit, so an editor holding any earlier
 * version gets a conflict instead of saving over the restore. Its version is
 * above the stored one and the backed-up one, and at least the restore time in
 * milliseconds. A save adds 1 and takes well over a millisecond, so no version
 * issued before the restore is that high. That also holds for a document that
 * was deleted, or deleted and created again, after the backup.
 */
function restamp<T extends VersionedDocument>(
  doc: T,
  currentVersions: ReadonlyMap<string, number>,
  now: Date,
): T {
  const stored = currentVersions.get(doc._id) ?? 0;
  const version = Math.max(stored + 1, doc.version + 1, now.getTime());
  return { ...doc, version, updatedAt: now };
}

async function endSession(session: ClientSession, action: string): Promise<void> {
  try {
    await session.endSession();
  } catch (error) {
    console.error(`Failed to end the MongoDB session after ${action}:`, error);
  }
}

/** One snapshot, so a crag saved during the backup is stored all before or all after that save. */
async function readSnapshot(db: Db): Promise<Required<BackupLists>> {
  const session = db.client.startSession({ snapshot: true });
  try {
    // A session runs one operation at a time.
    const crags = await cragsCol(db).find({}, { session }).toArray();
    const sectors = await sectorsCol(db).find({}, { session }).toArray();
    const members = await membersCol(db).find({}, { session }).toArray();
    const ascents = await ascentsCol(db).find({}, { session }).toArray();
    const routeComments = await routeCommentsCol(db).find({}, { session }).toArray();
    const userProfiles = await userProfilesCol(db).find({}, { session }).toArray();
    return { crags, sectors, members, ascents, routeComments, userProfiles };
  } finally {
    await endSession(session, 'reading the backup snapshot');
  }
}

async function inTransaction(
  db: Db,
  action: string,
  work: (session: ClientSession) => Promise<void>,
): Promise<void> {
  const session = db.client.startSession();
  try {
    await session.withTransaction(() => work(session));
  } finally {
    await endSession(session, action);
  }
}

function stagingName(name: string): string {
  return `${name}${STAGING_SUFFIX}`;
}

async function collectionExists(db: Db, name: string): Promise<boolean> {
  return db.listCollections({ name }, { nameOnly: true }).hasNext();
}

async function dropIfExists(db: Db, name: string): Promise<void> {
  if (await collectionExists(db, name)) await db.dropCollection(name);
}

/**
 * Fills the staging copy of one collection, with the live collection's
 * indexes, so a unique index rejects a bad backup before anything is swapped.
 * No transaction, so its size and run time have no limit.
 */
async function fillStaging(db: Db, { name, docs }: Replacement): Promise<void> {
  const staging = stagingName(name);
  // Left over when an earlier restore stopped before the swap.
  await dropIfExists(db, staging);
  const target = await db.createCollection(staging);
  if (await collectionExists(db, name)) {
    const indexes = (await db.collection(name).indexes())
      .filter((index) => index.name !== '_id_')
      .map(({ v: _v, ns: _ns, ...index }) => index);
    if (indexes.length > 0) await target.createIndexes(indexes);
  }
  if (docs.length > 0) {
    await target.insertMany(docs.map((doc) => ({ ...doc })));
  }
}

/** Best effort after a failed fill, so the error that stopped it is the one reported. */
async function dropStaging(db: Db, replacements: readonly Replacement[]): Promise<void> {
  for (const { name } of replacements) {
    try {
      await dropIfExists(db, stagingName(name));
    } catch (error) {
      console.error(`Failed to drop ${stagingName(name)}:`, error);
    }
  }
}

/** One gzip Extended JSON file under `backups/mongo/`. */
export interface MongoBackup {
  format: typeof BACKUP_FORMAT;
  createdAt: Date;
  /** The database the backup was read from. */
  db: string;
  crags: CragDocument[];
  sectors: SectorDocument[];
  members: BackupMember[];
  /** Users' logbooks. Absent in files written before they were backed up. */
  ascents?: BackupAscent[];
  /** Absent in files written before they were backed up. */
  routeComments?: BackupRouteComment[];
  /** Names shown next to comments. Absent in files written before they were backed up. */
  userProfiles?: UserProfileDocument[];
}

/** The document lists of a backup. */
export type BackupLists = Pick<
  MongoBackup,
  'crags' | 'sectors' | 'members' | 'ascents' | 'routeComments' | 'userProfiles'
>;

/** Users' data only for the whole database, and only when the file has it. */
export interface BackupCounts {
  crags: number;
  sectors: number;
  members: number;
  ascents?: number;
  routeComments?: number;
  userProfiles?: number;
}

export interface RestoreSummary {
  inFile: BackupCounts;
  current: BackupCounts;
}

export interface RestoredCrag {
  source: CragDocument['source'];
  counts: BackupCounts;
}

export interface PruneResult {
  deleted: string[];
  failed: { path: string; reason: string }[];
}

export function backupStoragePath(date: Date): string {
  const stamp = date.toISOString().slice(0, 19).replace(/:/g, '-');
  return `${BACKUP_FOLDER}/${stamp}Z.json.gz`;
}

/** The backup's UTC time, or null for any path that is not a backup file name. */
export function parseBackupPath(path: string): Date | null {
  const match = BACKUP_PATH_PATTERN.exec(path);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // Rejects stamps that roll over, such as month 13 or 31 February.
  return backupStoragePath(date) === path ? date : null;
}

export function encodeBackup(backup: MongoBackup): Buffer {
  return gzipSync(Buffer.from(BSON.EJSON.stringify(backup, { relaxed: true }), 'utf-8'));
}

export function decodeBackup(bytes: Buffer): MongoBackup {
  let parsed: unknown;
  try {
    parsed = BSON.EJSON.parse(gunzipSync(bytes).toString('utf-8'), { relaxed: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`The backup is not gzip Extended JSON: ${reason}`);
  }
  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) {
    throw new Error(`The backup is not format ${BACKUP_FORMAT}.`);
  }
  if (!(parsed.createdAt instanceof Date) || typeof parsed.db !== 'string') {
    throw new Error('The backup has no createdAt date or database name.');
  }
  const ascents = readOptionalList(parsed, 'ascents', isUserEntry) as BackupAscent[] | undefined;
  const routeComments = readOptionalList(parsed, 'routeComments', isUserEntry) as
    | BackupRouteComment[]
    | undefined;
  const userProfiles = readOptionalList(parsed, 'userProfiles', isUserProfile) as
    | UserProfileDocument[]
    | undefined;
  return {
    format: BACKUP_FORMAT,
    createdAt: parsed.createdAt,
    db: parsed.db,
    crags: readList(parsed, 'crags', isVersioned) as CragDocument[],
    sectors: readList(parsed, 'sectors', isSector) as SectorDocument[],
    members: readList(parsed, 'members', isMember) as BackupMember[],
    ...(ascents ? { ascents } : {}),
    ...(routeComments ? { routeComments } : {}),
    ...(userProfiles ? { userProfiles } : {}),
  };
}

/**
 * Backups to delete: older than 92 days, and not one of the newest 10.
 * A path that is not a backup file name is never selected.
 */
export function selectExpiredBackups(paths: readonly string[], now: Date): string[] {
  const cutoff = now.getTime() - RETENTION_DAYS * DAY_MS;
  return datedNewestFirst(paths)
    .slice(KEEP_NEWEST)
    .filter((entry) => entry.time < cutoff)
    .map((entry) => entry.path);
}

/** Backup file paths, newest first. */
export async function listBackups(storage: BackupStorage): Promise<string[]> {
  return datedNewestFirst(await storage.list(BACKUP_FOLDER)).map((entry) => entry.path);
}

export async function createBackup(
  db: Db,
  storage: BackupStorage,
  now: Date,
): Promise<{ path: string; counts: BackupCounts }> {
  const snapshot = await readSnapshot(db);
  if (snapshot.crags.length === 0) {
    // Usually a wrong MONGODB_DB. Saving it would push good backups toward pruning.
    throw new Error(`Database "${db.databaseName}" has no crags. Check MONGODB_DB. Nothing was saved.`);
  }
  const backup: MongoBackup = {
    format: BACKUP_FORMAT,
    createdAt: now,
    db: db.databaseName,
    ...snapshot,
  };
  const bytes = encodeBackup(backup);
  try {
    // Read it back the way a restore will. A file no restore accepts must fail the run, not
    // count as a good backup that pushes the older good ones toward pruning.
    decodeBackup(bytes);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `A restore would refuse this backup: ${reason} Fix that document in MongoDB. Nothing was saved.`,
    );
  }
  const path = backupStoragePath(now);
  await storage.upload(path, bytes);
  return { path, counts: countBackup(backup) };
}

/**
 * Call it only after `createBackup` succeeds, so a failed run deletes nothing.
 * Tries every expired file, so one failed delete does not keep the rest.
 */
export async function pruneBackups(storage: BackupStorage, now: Date): Promise<PruneResult> {
  const expired = selectExpiredBackups(await storage.list(BACKUP_FOLDER), now);
  const result: PruneResult = { deleted: [], failed: [] };
  for (const path of expired) {
    try {
      await storage.remove(path);
      result.deleted.push(path);
    } catch (error) {
      result.failed.push({ path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

/**
 * Counts in the file and in the database, for one crag or for everything.
 * The database's ascents, comments, and profiles are counted only when the
 * file has them, since only then does a restore replace them.
 */
export async function summarizeRestore(
  db: Db,
  backup: MongoBackup,
  cragId?: string,
): Promise<RestoreSummary> {
  const cragFilter = cragId === undefined ? {} : { _id: cragId };
  const childFilter = cragId === undefined ? {} : { cragId };
  const [crags, sectors, members] = await Promise.all([
    cragsCol(db).countDocuments(cragFilter),
    sectorsCol(db).countDocuments(childFilter),
    membersCol(db).countDocuments(childFilter),
  ]);
  const current: BackupCounts = { crags, sectors, members };
  if (cragId === undefined && backup.ascents) {
    current.ascents = await ascentsCol(db).countDocuments();
  }
  if (cragId === undefined && backup.routeComments) {
    current.routeComments = await routeCommentsCol(db).countDocuments();
  }
  if (cragId === undefined && backup.userProfiles) {
    current.userProfiles = await userProfilesCol(db).countDocuments();
  }
  return { inFile: countBackup(backup, cragId), current };
}

/**
 * Replaces one crag, its sectors, and its members with the backed-up copies,
 * in one transaction. Other crags are not touched, nor are users' ascents,
 * comments, and profiles: ascents and comments find their routes again by id
 * or upstream id. A duplicate
 * key, such as a backed-up sector id that another crag now owns, aborts the
 * whole restore.
 */
export async function restoreCrag(
  db: Db,
  backup: MongoBackup,
  cragId: string,
  now: Date,
): Promise<RestoredCrag> {
  const crag = backup.crags.find((doc) => doc._id === cragId);
  if (!crag) {
    throw new Error(`Crag "${cragId}" is not in this backup.`);
  }
  const sectors = backup.sectors.filter((doc) => doc.cragId === cragId);
  const members = backup.members.filter((doc) => doc.cragId === cragId);

  await inTransaction(db, 'restoring a crag', async (session) => {
    const currentCrag = await cragsCol(db).findOne(
      { _id: cragId },
      { projection: { version: 1 }, session },
    );
    const currentSectors = await sectorsCol(db)
      .find({ _id: { $in: sectors.map((doc) => doc._id) } }, { projection: { version: 1 }, session })
      .toArray();

    const { _id, ...fields } = restamp(crag, versionsById(currentCrag ? [currentCrag] : []), now);
    await cragsCol(db).replaceOne({ _id }, fields, { upsert: true, session });

    await sectorsCol(db).deleteMany({ cragId }, { session });
    if (sectors.length > 0) {
      const sectorVersions = versionsById(currentSectors);
      await sectorsCol(db).insertMany(
        sectors.map((doc) => restamp(doc, sectorVersions, now)),
        { session },
      );
    }

    await membersCol(db).deleteMany({ cragId }, { session });
    if (members.length > 0) {
      await membersCol(db).insertMany(members.map((doc) => ({ ...doc })), { session });
    }
  });

  return { source: crag.source, counts: countBackup(backup, cragId) };
}

/**
 * Replaces the crag collections with the backup, and the users' ascents,
 * comments, and profiles when the file has them: an older file without them
 * leaves them as they are. Indexes are kept. It fills a staging copy of each collection
 * first, with no transaction and so no time limit, then renames each copy
 * over the live one. If filling fails, the live collections are untouched.
 * The renames run back to back, so for a
 * moment a reader can see restored crags with the old sectors. Afterwards it
 * creates the API's indexes, which a collection that was missing lacks.
 */
export async function restoreAll(db: Db, backup: MongoBackup, now: Date): Promise<BackupCounts> {
  if (backup.crags.length === 0) {
    throw new Error('The backup has no crags. Restoring it would empty the database.');
  }
  const versionOnly = { projection: { version: 1 } };
  const cragVersions = versionsById(await cragsCol(db).find({}, versionOnly).toArray());
  const sectorVersions = versionsById(await sectorsCol(db).find({}, versionOnly).toArray());
  const replacements: Replacement[] = [
    {
      name: cragsCol(db).collectionName,
      docs: backup.crags.map((doc) => restamp(doc, cragVersions, now)),
    },
    {
      name: sectorsCol(db).collectionName,
      docs: backup.sectors.map((doc) => restamp(doc, sectorVersions, now)),
    },
    { name: membersCol(db).collectionName, docs: backup.members },
    ...(backup.ascents ? [{ name: ascentsCol(db).collectionName, docs: backup.ascents }] : []),
    ...(backup.routeComments
      ? [{ name: routeCommentsCol(db).collectionName, docs: backup.routeComments }]
      : []),
    ...(backup.userProfiles
      ? [{ name: userProfilesCol(db).collectionName, docs: backup.userProfiles }]
      : []),
  ];

  try {
    for (const replacement of replacements) await fillStaging(db, replacement);
  } catch (error) {
    await dropStaging(db, replacements);
    throw error;
  }
  for (const { name } of replacements) {
    await db.renameCollection(stagingName(name), name, { dropTarget: true });
  }
  // A collection that was missing had no indexes to copy into its staging copy.
  await ensureIndexes(db);
  return countBackup(backup);
}
