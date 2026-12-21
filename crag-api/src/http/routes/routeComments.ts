import type { RouteCommentList } from '@crag-to-all/shared-crag';
import type { Db, RouteCommentDocument, WithId } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
import { logWarn } from '../../log/logger';
import {
  deleteRouteComment,
  findRouteComment,
  hasWriteMembership,
  insertRouteComment,
  listRouteComments,
  requireReadableRoute,
  resolveRoutes,
  updateRouteComment,
} from '../../store';
import { toRouteCommentView } from '../../store/convertors';
import type { AuthDirectory, IdTokenVerifier } from '../../types';
import { asyncHandler, forbidden } from '../errors';
import { bearerAuth, loadedCaller } from '../middleware';
import { parseObjectId, parseRouteCommentWrite, parseRouteId } from '../validate';

/**
 * Current Auth display names of the comments' authors. Empty when there is no
 * directory or it fails: a comment still shows, without a name.
 */
async function authorNames(
  docs: ReadonlyArray<RouteCommentDocument>,
  directory: AuthDirectory | undefined,
): Promise<Map<string, string | null>> {
  const uids = [...new Set(docs.map((doc) => doc.uid))];
  if (uids.length === 0 || !directory) return new Map();
  try {
    const profiles = await directory.getByUids(uids);
    return new Map(profiles.map((profile) => [profile.uid, profile.name]));
  } catch (error) {
    logWarn('Failed to read Auth profiles for route comments', { uids: uids.length }, error);
    return new Map();
  }
}

/** The comment's route id now. The stored one when the route is gone. */
async function currentRouteId(db: Db, doc: RouteCommentDocument): Promise<string> {
  return (await resolveRoutes(db, [doc])).get(doc.routeId)?.route.id ?? doc.routeId;
}

/**
 * A route's comments. Anyone who can read the route reads them, and any
 * signed-in user writes one. Only the author edits a comment. The author, a
 * superadmin, or an owner or admin of the crag deletes it. A comment is the
 * author's data, so only a delete by someone else leaves an audit entry,
 * which the crag's owners and admins can read.
 */
export function routeCommentRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const readCaller = bearerAuth(auth, true);
  const router = Router();

  async function view(doc: WithId<RouteCommentDocument>, routeId: string) {
    const names = await authorNames([doc], accounts);
    return toRouteCommentView(doc, routeId, names.get(doc.uid) ?? null);
  }

  router.get(
    '/api/routes/:routeId/comments',
    readCaller,
    asyncHandler(async (req, res) => {
      const routeId = parseRouteId(req.params.routeId);
      const found = await requireReadableRoute(db, routeId, req.caller ?? null);
      const docs = await listRouteComments(db, found);
      const names = await authorNames(docs, accounts);
      const body: RouteCommentList = {
        comments: docs.map((doc) => toRouteCommentView(doc, found.route.id, names.get(doc.uid) ?? null)),
      };
      res.json(body);
    }),
  );

  router.post(
    '/api/routes/:routeId/comments',
    authenticate,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const routeId = parseRouteId(req.params.routeId);
      const { comment } = parseRouteCommentWrite(req.body);
      const found = await requireReadableRoute(db, routeId, caller);
      const created = await insertRouteComment(db, caller.uid, found, comment);
      const body = await view(created, found.route.id);
      res.locals.auditExempt = true;
      res.status(201).location(`/api/comments/${body.id}`).json(body);
    }),
  );

  router.put(
    '/api/comments/:commentId',
    authenticate,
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
