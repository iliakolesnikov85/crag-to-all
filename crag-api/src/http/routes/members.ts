import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import {
  deleteMember,
  listCallerMemberships,
  listMembers,
  requireMemberManager,
  upsertMember,
} from '../../store';
import type { AuthDirectory, IdTokenVerifier } from '../../types';
import { attachAccountProfiles, lookupVerifiedAccount } from '../accounts';
import { asyncHandler } from '../errors';
import { bearerAuth, loadedCaller } from '../middleware';
import { parseAccountEmail, parseCragId, parseMemberRole, parseMemberUserId } from '../validate';

/** The caller's memberships, account lookup, and a crag's owner and admin rows. */
export function memberRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const router = Router();

  router.get(
    '/api/me/memberships',
    authenticate,
    asyncHandler(async (req, res) => {
      res.json({ memberships: await listCallerMemberships(db, loadedCaller(req)) });
    }),
  );

  router.get(
    '/api/crags/:cragId/accounts',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      await requireMemberManager(db, cragId, loadedCaller(req));
      const email = parseAccountEmail(req.query.email);
      res.json(await lookupVerifiedAccount(accounts, email));
    }),
  );

  router.get(
    '/api/crags/:cragId/members',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const members = await listMembers(db, cragId, loadedCaller(req));
      res.json(await attachAccountProfiles(members, accounts));
    }),
  );

  router.put(
    '/api/crags/:cragId/members/:userId',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const userId = parseMemberUserId(req.params.userId);
      const role = parseMemberRole(req.body);
      res.json(await upsertMember(db, cragId, userId, role, loadedCaller(req)));
    }),
  );

  router.delete(
    '/api/crags/:cragId/members/:userId',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const userId = parseMemberUserId(req.params.userId);
      await deleteMember(db, cragId, userId, loadedCaller(req));
      res.status(204).send();
    }),
  );

  return router;
}
