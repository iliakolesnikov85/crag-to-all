import {
  BSON,
  type AscentDocument,
  type Db,
  type Document,
  type RouteCommentDocument,
  type WithId,
} from '@crag-to-all/shared-firebase';
import { ascentsCol, routeCommentsCol } from './collections';

interface ActivityCursor {
  updatedAt: Date;
  id: BSON.ObjectId;
}

function encodeCursor(doc: ActivityDocument): string {
  return `${doc.updatedAt.getTime()}_${doc._id.toHexString()}`;
}

function decodeCursor(cursor: string): ActivityCursor | null {
  const match = ACTIVITY_CURSOR_PATTERN.exec(cursor);
  if (!match) return null;
  return { updatedAt: new Date(Number(match[1])), id: new BSON.ObjectId(match[2]) };
}

/** Items after the cursor's item, in activity order. */
function afterCursor(after: ActivityCursor): Document {
  return {
    $or: [
      { updatedAt: { $lt: after.updatedAt } },
      { updatedAt: after.updatedAt, _id: { $lt: after.id } },
    ],
  };
}

/**
 * One collection's part of a page: its own sort and limit come first, so
 * each part reads its `updatedAt` index and only a page's worth of documents
 * is merged.
 */
function branch(match: Document, kind: ActivityDocument['kind'], take: number): Document[] {
  return [
    { $match: match },
    { $sort: { updatedAt: -1, _id: -1 } },
    { $limit: take },
    { $addFields: { kind: { $literal: kind } } },
  ];
}

/** `<updatedAt in ms>_<_id hex>`. `parseActivityQuery` checks a cursor against it. */
export const ACTIVITY_CURSOR_PATTERN = /^(\d{1,15})_([0-9a-f]{24})$/;

export type ActivityDocument =
  | (WithId<AscentDocument> & { kind: 'ascent' })
  | (WithId<RouteCommentDocument> & { kind: 'comment' });

export interface ActivityQuery {
  /** Only this author's items. */
  uid?: string;
  /** Only items last written at or after this time. */
  from?: Date;
  /** Only items last written at or before this time. */
  to?: Date;
  /** `nextCursor` of the previous page. */
  cursor?: string;
  limit: number;
}

export interface StoredActivityPage {
  items: ActivityDocument[];
  nextCursor: string | null;
}

/** What one user wrote in all. */
export interface UserWriteCounts {
  comments: number;
  ascents: number;
}

/**
 * Comments and ascents of every crag in one list, the latest written first.
 * An edit counts as a write, so an old post edited into spam comes back to
 * the top. `_id` breaks ties, and an ObjectId names one document across both
 * collections.
 */
export async function listActivity(db: Db, query: ActivityQuery): Promise<StoredActivityPage> {
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  const written = {
    ...(query.from ? { $gte: query.from } : {}),
    ...(query.to ? { $lte: query.to } : {}),
  };
  const match: Document = {
    ...(query.uid !== undefined ? { uid: query.uid } : {}),
    ...(query.from || query.to ? { updatedAt: written } : {}),
    ...(after ? afterCursor(after) : {}),
  };
  const take = query.limit + 1;
  const pipeline: Document[] = [
    ...branch(match, 'ascent', take),
    { $unionWith: { coll: routeCommentsCol(db).collectionName, pipeline: branch(match, 'comment', take) } },
    { $sort: { updatedAt: -1, _id: -1 } },
    { $limit: take },
  ];
  const docs = await ascentsCol(db).aggregate<ActivityDocument>(pipeline).toArray();
  const items = docs.slice(0, query.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: docs.length > query.limit && last ? encodeCursor(last) : null,
  };
}

export async function countUserWrites(db: Db, uid: string): Promise<UserWriteCounts> {
  const [comments, ascents] = await Promise.all([
    routeCommentsCol(db).countDocuments({ uid }),
    ascentsCol(db).countDocuments({ uid }),
  ]);
  return { comments, ascents };
}

/** Deletes every comment and ascent of the user, and says how many went. */
export async function deleteUserWrites(db: Db, uid: string): Promise<UserWriteCounts> {
  const [comments, ascents] = await Promise.all([
    routeCommentsCol(db).deleteMany({ uid }),
    ascentsCol(db).deleteMany({ uid }),
  ]);
  return { comments: comments.deletedCount, ascents: ascents.deletedCount };
}
