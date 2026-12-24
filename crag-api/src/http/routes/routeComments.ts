import type { RouteCommentList } from '@crag-to-all/shared-crag';
import type { Db, RouteCommentDocument, WithId } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
import {
  deleteRouteComment,
  deleteUserWrites,
  ensureUserProfile,
  findRouteComment,
  findUserNames,
  hasWriteMembership,
  insertRouteComment,
  isUserBlocked,
  listRouteComments,
  requireReadableRoute,
  resolveRoutes,
  undoWriteOfDeletedAccount,
  updateRouteComment,
} from '../../store';
import { toRouteCommentView } from '../../store/convertors';
import type { IdTokenVerifier } from '../../types';
import { asyncHandler, blocked, forbidden } from '../errors';
import { bearerAuth, loadedCaller, requireNotBlocked } from '../middleware';
import { parseObjectId, parseRouteCommentWrite, parseRouteId } from '../validate';
import type { WriteQuota } from '../writeQuota';

/** The comment's route id now. The stored one when the route is gone. */
async function currentRouteId(db: Db, doc: RouteCommentDocument): Promise<string> {
  return (await resolveRoutes(db, [doc])).get(doc.routeId)?.route.id ?? doc.routeId;
}

/**
 * A route's comments. Anyone who can read the route reads them, and any
 * signed-in user writes one. Only the author edits a comment. The author, a
 * superadmin, or an owner or admin of the crag deletes it. A comment is the
 * author's data, so only a delete by someone else leaves an audit entry,
 * which the crag's owners and admins can read. Authors' names come from
 * `user_profiles`, so a page of comments never calls Firebase Auth. Writing a
 * comment creates the author's profile. An author with no profile shows
 * without a name. A blocked user writes, edits, and deletes nothing but
 * their own comments, and `quota` limits how many comments each user writes.
 */
export function routeCommentRoutes(db: Db, auth: IdTokenVerifier | undefined, quota: WriteQuota): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
  const readCaller = bearerAuth(auth, true);
  const router = Router();

  async function view(doc: WithId<RouteCommentDocument>, routeId: string) {
    const names = await findUserNames(db, [doc.uid]);
    return toRouteCommentView(doc, routeId, names.get(doc.uid) ?? null);
  }

  router.get(
    '/api/routes/:routeId/comments',
    readCaller,
    asyncHandler(async (req, res) => {
      const routeId = parseRouteId(req.params.routeId);
      const found = await requireReadableRoute(db, routeId, req.caller ?? null);
      const docs = await listRouteComments(db, found);
      const names = await findUserNames(db, docs.map((doc) => doc.uid));
      const body: RouteCommentList = {
        comments: docs.map((doc) => toRouteCommentView(doc, found.route.id, names.get(doc.uid) ?? null)),
      };
      res.json(body);
    }),
  );

  router.post(
    '/api/routes/:routeId/comments',
    authenticate,
    notBlocked,
    quota('comment.create'),
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const routeId = parseRouteId(req.params.routeId);
      const { comment } = parseRouteCommentWrite(req.body);
      const found = await requireReadableRoute(db, routeId, caller);
      await ensureUserProfile(db, caller.uid, caller.name ?? null);
      const created = await insertRouteComment(db, caller.uid, found, comment);
      await undoWriteOfDeletedAccount(db, caller.uid);
      // A block that landed after `notBlocked` may have deleted the user's posts before this one was saved.
      if (await isUserBlocked(db, caller.uid)) {
        await deleteUserWrites(db, caller.uid);
        throw blocked();
      }
      const body = await view(created, found.route.id);
      res.locals.auditExempt = true;
      res.status(201).location(`/api/comments/${body.id}`).json(body);
    }),
  );

  router.put(
    '/api/comments/:commentId',
    authenticate,
    notBlocked,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const commentId = parseObjectId(req.params.commentId);
      const { comment } = parseRouteCommentWrite(req.body);
      const existing = await findRouteComment(db, commentId);
      if (existing.uid !== caller.uid) throw forbidden();
      const updated = await updateRouteComment(db, commentId, caller.uid, comment);
      const body = await view(updated, await currentRouteId(db, updated));
      res.locals.auditExempt = true;
      res.json(body);
    }),
  );

  router.delete(
    '/api/comments/:commentId',
    authenticate,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const commentId = parseObjectId(req.params.commentId);
      const existing = await findRouteComment(db, commentId);
      if (existing.uid === caller.uid) {
        await deleteRouteComment(db, commentId);
        res.locals.auditExempt = true;
        res.status(204).send();
        return;
      }
      if (!caller.superadmin && !(await hasWriteMembership(db, existing.cragId, caller.uid))) {
        throw forbidden();
      }
      if (await isUserBlocked(db, caller.uid)) throw blocked();
      const live = (await resolveRoutes(db, [existing])).get(existing.routeId);
      const before = await view(existing, live?.route.id ?? existing.routeId);
      await deleteRouteComment(db, commentId);
      await recordAudit(db, req, res, {
        action: 'comment.delete',
        cragId: existing.cragId,
        target: { type: 'comment', id: commentId.toHexString(), label: live?.route.name ?? existing.routeId },
        before,
      });
      res.status(204).send();
    }),
  );

  return router;
}
