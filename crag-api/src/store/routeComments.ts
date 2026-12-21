import type { BSON, Db, Filter, RouteCommentDocument, WithId } from '@crag-to-all/shared-firebase';
import { notFound } from '../http/errors';
import { now, routeCommentsCol } from './collections';
import type { ResolvedRoute } from './routeRefs';

/** A comment saved under an earlier id of this route still belongs to it. */
function routeFilter(found: ResolvedRoute): Filter<RouteCommentDocument> {
  const byId = { routeId: found.route.id };
  if (!found.route.externalId) return byId;
  return { $or: [byId, { cragId: found.cragId, routeExternalId: found.route.externalId }] };
}

export async function insertRouteComment(
  db: Db,
  uid: string,
  found: ResolvedRoute,
  comment: string,
): Promise<WithId<RouteCommentDocument>> {
  const timestamp = now();
  const doc: RouteCommentDocument = {
    uid,
    cragId: found.cragId,
    routeId: found.route.id,
    ...(found.route.externalId ? { routeExternalId: found.route.externalId } : {}),
    comment,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const { insertedId } = await routeCommentsCol(db).insertOne(doc);
  return { ...doc, _id: insertedId };
}

export async function findRouteComment(
  db: Db,
  commentId: BSON.ObjectId,
): Promise<WithId<RouteCommentDocument>> {
  const doc = await routeCommentsCol(db).findOne({ _id: commentId });
  if (!doc) throw notFound('comment');
  return doc;
}

/** Only the author's own comment changes. Any other is not found. */
export async function updateRouteComment(
  db: Db,
  commentId: BSON.ObjectId,
  uid: string,
  comment: string,
): Promise<WithId<RouteCommentDocument>> {
  const updated = await routeCommentsCol(db).findOneAndUpdate(
    { _id: commentId, uid },
    { $set: { comment, updatedAt: now() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('comment');
  return updated;
}

export async function deleteRouteComment(db: Db, commentId: BSON.ObjectId): Promise<void> {
  const { deletedCount } = await routeCommentsCol(db).deleteOne({ _id: commentId });
  if (deletedCount === 0) throw notFound('comment');
}

/** Newest first. */
export async function listRouteComments(
  db: Db,
  found: ResolvedRoute,
): Promise<Array<WithId<RouteCommentDocument>>> {
  return routeCommentsCol(db).find(routeFilter(found)).sort({ createdAt: -1, _id: -1 }).toArray();
}
