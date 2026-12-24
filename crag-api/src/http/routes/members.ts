import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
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
import { bearerAuth, loadedCaller, requireNotBlocked } from '../middleware';
import { parseAccountEmail, parseCragId, parseMemberRole, parseMemberUserId } from '../validate';

/** The caller's memberships, account lookup, and a crag's owner and admin rows. */
export function memberRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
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
    notBlocked,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const userId = parseMemberUserId(req.params.userId);
      const role = parseMemberRole(req.body);
      const { member, previousRole } = await upsertMember(db, cragId, userId, role, loadedCaller(req));
      await recordAudit(db, req, res, {
        action: 'member.upsert',
        cragId,
        target: { type: 'member', id: userId },
        ...(previousRole ? { before: { role: previousRole } } : {}),
        after: { role: member.role },
      });
      res.json(member);
    }),
  );

  router.delete(
    '/api/crags/:cragId/members/:userId',
    authenticate,
    notBlocked,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const userId = parseMemberUserId(req.params.userId);
      const role = await deleteMember(db, cragId, userId, loadedCaller(req));
      await recordAudit(db, req, res, {
        action: 'member.delete',
        cragId,
        target: { type: 'member', id: userId },
        before: { role },
      });
      res.status(204).send();
    }),
  );

  return router;
}
