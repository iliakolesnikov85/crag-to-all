import {
  CRAG_DATA_PROTOCOL,
  foldRouteStats,
  type CragData,
  type CragRouteStats,
  type SectorRouteStatsInput,
} from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import {
  alreadyExists,
  conflict,
  forbidden,
  isDuplicateKeyError,
  notFound,
  readOnly,
  versionConflict,
} from '../http/errors';
import { logWarn } from '../log/logger';
import type {
  AuthCaller,
  CragCreateInput,
  CragDocument,
  CragMemberDocument,
  CragPatchInput,
  CragResponse,
  SectorDocument,
} from '../types';
import { canReadCrag, hasWriteMembership, isPublicCrag } from './access';
import { cragsCol, membersCol, now, sectorsCol } from './collections';
import { toCrag, toCragData, toCragResponse } from './convertors';
import { listCallerMemberships } from './members';

interface SectorCount {
  _id: string;
  sectorCount: number;
}

function compareSectorsByOrder(a: SectorDocument, b: SectorDocument): number {
  if (a.order !== b.order) return a.order - b.order;
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

async function loadRouteStatsByCrag(db: Db): Promise<Map<string, CragRouteStats>> {
  const docs = await sectorsCol(db)
    .find(
      {},
      {
        projection: {
          cragId: 1,
          geo: 1,
          season: 1,
          altitude: 1,
          'routes.type': 1,
          'routes.grade': 1,
        },
      },
    )
    .toArray();
  const grouped = new Map<string, SectorRouteStatsInput[]>();
  for (const doc of docs) {
    const sectors = grouped.get(doc.cragId) ?? [];
    // The projection keeps only each route's type and grade, which is all the fold reads.
    sectors.push({ ...doc, routes: doc.routes ?? [] });
    grouped.set(doc.cragId, sectors);
  }
  return new Map(
    [...grouped.entries()].map(([cragId, sectors]) => [cragId, foldRouteStats(sectors)]),
  );
}

/** A hidden crag is not found when this caller cannot read it. */
async function loadReadableCrag(
  db: Db,
  cragId: string,
  caller: AuthCaller,
): Promise<CragDocument> {
  const crag = await loadCrag(db, cragId);
  if (!(await canReadCrag(db, crag, caller))) throw notFound('crag');
  return crag;
}

/** A superadmin, or a `crag_members` owner or admin of this crag. */
async function requireManager(
  db: Db,
  crag: CragDocument,
  caller: AuthCaller,
): Promise<CragDocument> {
  if (caller.superadmin || (await hasWriteMembership(db, crag._id, caller.uid))) {
    return crag;
  }
  throw forbidden();
}

function duplicateKeyField(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('keyPattern' in error)) return undefined;
  const pattern = (error as { keyPattern?: unknown }).keyPattern;
  if (typeof pattern !== 'object' || pattern === null) return undefined;
  return Object.keys(pattern)[0];
}

/** A deleted crag and the membership rows deleted with it. */
export interface DeletedCrag {
  crag: CragDocument;
  members: CragMemberDocument[];
}

/** Writes homepage totals onto every crag. A crag with no sectors gets an empty total. */
export async function refreshAllRouteStats(db: Db): Promise<number> {
  const [crags, statsByCrag] = await Promise.all([
    cragsCol(db).find({}, { projection: { _id: 1 } }).toArray(),
    loadRouteStatsByCrag(db),
  ]);
  if (crags.length === 0) return 0;
  const emptyStats = foldRouteStats([]);
  await cragsCol(db).bulkWrite(
    crags.map((crag) => ({
      updateOne: {
        filter: { _id: crag._id },
        update: { $set: { routeStats: statsByCrag.get(crag._id) ?? emptyStats } },
      },
    })),
  );
  return crags.length;
}

export async function listCrags(db: Db, caller: AuthCaller | null) {
  const [docs, counts, staffIds] = await Promise.all([
    cragsCol(db).find().sort({ name: 1 }).toArray(),
    sectorsCol(db)
      .aggregate<SectorCount>([
        { $group: { _id: '$cragId', sectorCount: { $sum: 1 } } },
      ])
      .toArray(),
    caller && !caller.superadmin
      ? listCallerMemberships(db, caller).then((rows) => new Set(rows.map((row) => row.cragId)))
      : Promise.resolve(null),
  ]);
  const countById = new Map(counts.map((row) => [row._id, row.sectorCount]));
  const visible = docs.filter((doc) => {
    if (isPublicCrag(doc)) return true;
    if (!caller || !staffIds) return caller?.superadmin === true;
    return staffIds.has(doc._id);
  });
  const includeExternalId = caller?.superadmin === true;
  // A crag the nightly refresh has not reached yet has no total. Leave it off
  // rather than report zero routes.
  return visible.map((doc) => toCrag(doc, countById.get(doc._id) ?? 0, includeExternalId));
}

/** Inserts an empty crag and no `crag_members` row. */
export async function createCrag(db: Db, input: CragCreateInput): Promise<CragResponse> {
  const updatedAt = now();
  const doc: CragDocument = {
    _id: input.cragId,
    name: input.name,
    source: input.source,
    protocolVersion: CRAG_DATA_PROTOCOL,
    description: [],
    trails: [],
    markers: [],
    published: false,
    country: input.country,
    version: 1,
    updatedAt,
  };
  if (input.externalId !== undefined) doc.externalId = input.externalId;
  try {
    await cragsCol(db).insertOne(doc);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      if (duplicateKeyField(error) === 'externalId') {
        throw alreadyExists(`A crag with externalId "${input.externalId}" already exists`);
      }
      throw alreadyExists(`Crag "${input.cragId}" already exists`);
    }
    throw error;
  }
  return toCragResponse(doc);
}

export async function loadCrag(db: Db, cragId: string): Promise<CragDocument> {
  const crag = await cragsCol(db).findOne({ _id: cragId });
  if (!crag) throw notFound('crag');
  return crag;
}

export async function getAssembledCrag(
  db: Db,
  cragId: string,
  caller: AuthCaller | null,
): Promise<CragData> {
  const crag = await loadCrag(db, cragId);
  if (!(await canReadCrag(db, crag, caller))) throw notFound('crag');
  const sectors = await sectorsCol(db).find({ cragId }).toArray();
  sectors.sort(compareSectorsByOrder);
  return toCragData(crag, sectors);
}

/**
 * The crag exists and this caller manages it: a superadmin, or a
 * `crag_members` owner or admin. Any source, extracted crags included.
 * Used for what the app owns on every crag, such as the gallery.
 * A hidden crag is not found when this caller cannot read it.
 */
export async function requireManagedCrag(
  db: Db,
  cragId: string,
  caller: AuthCaller,
): Promise<CragDocument> {
  return requireManager(db, await loadReadableCrag(db, cragId, caller), caller);
}

/**
 * The crag exists and this caller may change its content.
 * A hidden crag is not found when this caller cannot read it.
 * An extracted crag is read-only for every role that can see it.
 * An explorer crag allows a superadmin, or a `crag_members` owner or admin.
 */
export async function requireWritableCrag(
  db: Db,
  cragId: string,
  caller: AuthCaller,
): Promise<CragDocument> {
  const crag = await loadReadableCrag(db, cragId, caller);
  if (crag.source === 'external') {
    throw readOnly('An extracted crag is read-only');
  }
  return requireManager(db, crag, caller);
}

export async function patchCrag(
  db: Db,
  existing: CragDocument,
  patch: CragPatchInput,
): Promise<CragResponse> {
  const cragId = existing._id;
  if (existing.version !== patch.version) {
    throw versionConflict(existing.version);
  }

  const $set: Omit<Partial<CragDocument>, '_id'> = { updatedAt: now() };
  if (patch.name !== undefined) $set.name = patch.name;
  if (patch.published !== undefined) $set.published = patch.published;
  if (patch.country !== undefined) $set.country = patch.country;
  if (patch.description !== undefined) $set.description = patch.description;
  if (patch.trails !== undefined) $set.trails = patch.trails;
  if (patch.markers !== undefined) $set.markers = patch.markers;
  if (patch.images !== undefined) $set.images = patch.images;

  const updated = await cragsCol(db).findOneAndUpdate(
    { _id: cragId, version: patch.version },
    { $set, $inc: { version: 1 } },
    { returnDocument: 'after' },
  );
  if (!updated) {
    const current = await cragsCol(db).findOne({ _id: cragId });
    if (!current) throw notFound('crag');
    throw versionConflict(current.version);
  }
  return toCragResponse(updated);
}

/**
 * Deletes a crag that has no sectors, and its membership rows.
 * The check and both deletes commit together, so a failed member delete
 * cannot leave owners behind for a later crag with the same id.
 * Returns what was deleted, read in the same transaction.
 */
export async function deleteCrag(db: Db, cragId: string): Promise<DeletedCrag> {
  const session = db.client.startSession();
  try {
    return await session.withTransaction(async (): Promise<DeletedCrag> => {
      const crag = await cragsCol(db).findOne({ _id: cragId }, { session });
      if (!crag) throw notFound('crag');
      const sectorCount = await sectorsCol(db).countDocuments({ cragId }, { session });
      if (sectorCount > 0) {
        throw conflict('Crag still has sectors');
      }
      const deleted = await cragsCol(db).deleteOne({ _id: cragId }, { session });
      if (deleted.deletedCount !== 1) throw notFound('crag');
      const members = await membersCol(db).find({ cragId }, { session }).toArray();
      await membersCol(db).deleteMany({ cragId }, { session });
      return { crag, members };
    });
  } finally {
    try {
      await session.endSession();
    } catch (error) {
      logWarn('Failed to end the MongoDB session after deleting a crag', { cragId }, error);
    }
  }
}
