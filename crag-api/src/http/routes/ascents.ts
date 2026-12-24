import type { MyAscents } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
import {
  deleteAscent,
  deleteUserWrites,
  ensureUserProfile,
  findAscent,
  hasWriteMembership,
  insertAscent,
  isUserBlocked,
  listUserAscents,
  replaceAscent,
  requireReadableRoute,
  toAscentViews,
  undoWriteOfDeletedAccount,
} from '../../store';
import { toAscentView } from '../../store/convertors';
import type { IdTokenVerifier } from '../../types';
import { asyncHandler, blocked, notFound } from '../errors';
import { bearerAuth, loadedCaller, requireNotBlocked } from '../middleware';
import { parseAscentWrite, parseObjectId, parseRouteId } from '../validate';
import type { WriteQuota } from '../writeQuota';

/**
 * A signed-in user's logbook. The climber reads, edits, and deletes their own
 * ascents. A superadmin, or an owner or admin of the ascent's crag, may also
 * delete one, such as spam. An ascent is the climber's data, not the crag's,
 * so only a delete by someone else leaves an audit entry, which the crag's
 * owners and admins can read. Everyone reads a route's ascents in its feed
 * (`routeFeedRoutes`), but here another user's ascent is not found. A
 * blocked user logs, edits, and deletes nothing but their own ascents, and
 * `quota` limits how many ascents each climber logs.
 */
export function ascentRoutes(db: Db, auth: IdTokenVerifier | undefined, quota: WriteQuota): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
  const router = Router();

  router.get(
    '/api/me/ascents',
    authenticate,
    asyncHandler(async (req, res) => {
      const docs = await listUserAscents(db, loadedCaller(req).uid);
      const body: MyAscents = { ascents: await toAscentViews(db, docs) };
      res.json(body);
    }),
  );

  router.post(
    '/api/routes/:routeId/ascents',
    authenticate,
    notBlocked,
    quota('ascent.create'),
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const routeId = parseRouteId(req.params.routeId);
      const input = parseAscentWrite(req.body);
      const found = await requireReadableRoute(db, routeId, caller);
      await ensureUserProfile(db, caller.uid, caller.name ?? null);
      const created = await insertAscent(db, caller.uid, found, input);
      await undoWriteOfDeletedAccount(db, caller.uid);
      // A block that landed after `notBlocked` may have deleted the user's posts before this one was saved.
      if (await isUserBlocked(db, caller.uid)) {
        await deleteUserWrites(db, caller.uid);
        throw blocked();
      }
      const view = toAscentView(created, found, found.cragName);
      res.locals.auditExempt = true;
      res.status(201).location(`/api/ascents/${view.id}`).json(view);
    }),
  );

  router.put(
    '/api/ascents/:ascentId',
    authenticate,
    notBlocked,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const ascentId = parseObjectId(req.params.ascentId);
      const input = parseAscentWrite(req.body);
      const replaced = await replaceAscent(db, caller.uid, ascentId, input);
      const [view] = await toAscentViews(db, [replaced]);
      res.locals.auditExempt = true;
      res.json(view);
    }),
  );

  router.delete(
    '/api/ascents/:ascentId',
    authenticate,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const ascentId = parseObjectId(req.params.ascentId);
      const existing = await findAscent(db, ascentId);
      if (existing.uid === caller.uid) {
        await deleteAscent(db, ascentId);
        res.locals.auditExempt = true;
        res.status(204).send();
        return;
      }
      if (!caller.superadmin && !(await hasWriteMembership(db, existing.cragId, caller.uid))) {
        throw notFound('ascent');
      }
      if (await isUserBlocked(db, caller.uid)) throw blocked();
      const [view] = await toAscentViews(db, [existing]);
      await deleteAscent(db, ascentId);
      await recordAudit(db, req, res, {
        action: 'ascent.delete',
        cragId: existing.cragId,
        target: { type: 'ascent', id: ascentId.toHexString(), label: view.route.name },
        before: { uid: existing.uid, ...view },
      });
      res.status(204).send();
    }),
  );

  return router;
}
