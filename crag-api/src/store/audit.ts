import type { AuditAction, AuditEntry } from '@crag-to-all/shared-crag';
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
  action?: AuditAction;
  targetId?: string;
  from?: Date;
  to?: Date;
  /** `nextCursor` of the previous page. */
  cursor?: string;
  limit: number;
}

export interface StoredAuditPage {
  entries: Array<WithId<AuditEntry>>;
  nextCursor: string | null;
}

export async function insertAuditEntry(db: Db, entry: AuditEntry): Promise<void> {
  await auditCol(db).insertOne(entry);
}

/** Newest first. `nextCursor` is null on the last page. */
export async function listAuditEntries(db: Db, query: AuditQuery): Promise<StoredAuditPage> {
  const filter: Record<string, unknown> = {};
  if (query.cragId) filter.cragId = query.cragId;
  if (query.uid) filter['actor.uid'] = query.uid;
  if (query.action) filter.action = query.action;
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
