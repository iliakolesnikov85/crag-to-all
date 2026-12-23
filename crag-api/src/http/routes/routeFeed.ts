import type { RouteFeedPage } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { findUserNames, listRouteFeed, requireReadableRoute } from '../../store';
import { toRouteFeedItem } from '../../store/convertors';
import type { IdTokenVerifier } from '../../types';
import { asyncHandler } from '../errors';
import { bearerAuth } from '../middleware';
import { parseRouteFeedQuery, parseRouteId } from '../validate';

/**
 * A route's comments and ascents in one feed, newest day first. Anyone who
 * can read the route reads it, signed in or not, so every climber's ascents
 * of the route are public here. The logbook, `GET /api/me/ascents`, is the
 * climber's own. Authors' names come from `user_profiles`.
 */
export function routeFeedRoutes(db: Db, auth: IdTokenVerifier | undefined): Router {
  const readCaller = bearerAuth(auth, true);
  const router = Router();

  router.get(
    '/api/routes/:routeId/feed',
    readCaller,
    asyncHandler(async (req, res) => {
      const routeId = parseRouteId(req.params.routeId);
      const query = parseRouteFeedQuery(req.query);
      const found = await requireReadableRoute(db, routeId, req.caller ?? null);
      const page = await listRouteFeed(db, found, query);
      const names = await findUserNames(db, page.items.map((doc) => doc.uid));
      const body: RouteFeedPage = {
        items: page.items.map((doc) => toRouteFeedItem(doc, found.route.id, names.get(doc.uid) ?? null)),
        nextCursor: page.nextCursor,
      };
      res.json(body);
    }),
  );

  return router;
}
