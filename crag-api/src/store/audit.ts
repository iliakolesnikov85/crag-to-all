import type { AuditAction, AuditEntry, AuditSubAction } from '@crag-to-all/shared-crag';
import { BSON, type Db, type Filter, type WithId } from '@crag-to-all/shared-firebase';
import { auditCol } from './collections';

function encodeCursor(entry: WithId<AuditEntry>): string {
  return `${entry.ts.getTime()}_${entry._id.toHexString()}`;
}

function decodeCursor(cursor: string): { ts: Date; id: BSON.ObjectId } | null {
  const match = AUDIT_CURSOR_PATTERN.exec(cursor);
  if (!match) return null;
  return { ts: new Date(Number(match[1])), id: new BSON.ObjectId(match[2]) };
}

/** `<ts in ms>_<_id hex>`. `parseAuditQuery` checks a cursor against it. */
export const AUDIT_CURSOR_PATTERN = /^(\d{1,15})_([0-9a-f]{24})$/;

/** Every filter is optional. `from` and `to` are inclusive. */
export interface AuditQuery {
  cragId?: string;
  uid?: string;
  /** The actor's email, lowercase as the entry recorded it. The whole address. */
  email?: string;
  action?: AuditAction;
  /** Entries with at least one sub-change of this kind, under any action. */
  subAction?: AuditSubAction;
  /** Entries that added, edited, or removed this route. */
  routeId?: string;
  targetId?: string;
  from?: Date;
  to?: Date;
  /** `nextCursor` of the previous page. */
  cursor?: string;
  limit: number;
}

/**
 * The crags a caller may read entries of. The route sets it from the caller's
 * memberships, never from the query string. No scope means every crag.
 */
export interface AuditScope {
  cragIds: readonly string[];
}

export interface StoredAuditPage {
  entries: Array<WithId<AuditEntry>>;
  nextCursor: string | null;
}

export async function insertAuditEntry(db: Db, entry: AuditEntry): Promise<void> {
  await auditCol(db).insertOne(entry);
}

/**
 * Newest first. `nextCursor` is null on the last page. With a scope and no
 * `cragId`, only entries of the scope's crags. The caller checks that a
 * `cragId` is in the scope.
 */
export async function listAuditEntries(
  db: Db,
  query: AuditQuery,
  scope?: AuditScope,
): Promise<StoredAuditPage> {
  const filter: Record<string, unknown> = {};
  if (query.cragId) filter.cragId = query.cragId;
  else if (scope) filter.cragId = { $in: [...scope.cragIds] };
  if (query.uid) filter['actor.uid'] = query.uid;
  if (query.email) filter['actor.email'] = query.email;
  if (query.action) filter.action = query.action;
  if (query.subAction && query.routeId) {
    // The same sub-change must match both, not one each.
    filter.subChanges = { $elemMatch: { action: query.subAction, id: query.routeId } };
  } else if (query.subAction) {
    filter['subChanges.action'] = query.subAction;
  } else if (query.routeId) {
    filter['subChanges.id'] = query.routeId;
  }
  if (query.targetId) filter['target.id'] = query.targetId;
  if (query.from || query.to) {
    filter.ts = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lte: query.to } : {}),
    };
  }
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  if (after) {
    filter.$or = [{ ts: { $lt: after.ts } }, { ts: after.ts, _id: { $lt: after.id } }];
  }
  const docs = await auditCol(db)
    .find(filter as Filter<AuditEntry>)
    .sort({ ts: -1, _id: -1 })
    .limit(query.limit + 1)
    .toArray();
  const entries = docs.slice(0, query.limit);
  const last = entries[entries.length - 1];
  return {
    entries,
    nextCursor: docs.length > query.limit && last ? encodeCursor(last) : null,
  };
}
