import type {
  ActivityAuthor,
  ActivityPage,
  ActivityUser,
  AuditTarget,
  UserBlockResult,
} from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
import { logError } from '../../log/logger';
import {
  blockUserProfile,
  countUserWrites,
  deleteUserWrites,
  findCragNames,
  findModerationProfiles,
  listActivity,
  resolveRoutes,
  unblockUserProfile,
  type ActivityDocument,
  type ActivityQuery,
  type ModerationProfile,
} from '../../store';
import { toActivityItem } from '../../store/convertors';
import type { AuthAccountProfile, AuthDirectory, IdTokenVerifier } from '../../types';
import { findAccountByEmail, readAccountProfilesOrNone } from '../accounts';
import { accountsFailed, accountsUnavailable, asyncHandler, badRequest, HttpError } from '../errors';
import { bearerAuth, loadedCaller, requireNotBlocked, requireSuperadmin } from '../middleware';
import { parseActivityQuery, parseUserId } from '../validate';

/** The audit target of a block or an unblock, labelled with the user's name or email. */
function userTarget(user: ActivityUser): AuditTarget {
  const label = user.name ?? user.email;
  return { type: 'user', id: user.uid, ...(label ? { label } : {}) };
}

/** The user's public name, else their Auth name, with their email and block mark. */
function activityUser(
  uid: string,
  profile: ModerationProfile | undefined,
  account: AuthAccountProfile | undefined,
): ActivityUser {
  return {
    uid,
    name: profile?.name ?? account?.name ?? null,
    email: account?.email ?? null,
    blocked: profile?.blockedAt !== undefined,
  };
}

/**
 * Moderation, for superadmins only. The activity lists the comments and
 * ascents of every crag, the latest written first, or those of one author,
 * named by uid or by whole email, and only those written between `from` and
 * `to` when given. Blocking a user stops their writes at once (`requireNotBlocked`), deletes
 * everything they wrote, and disables their Firebase account. Unblocking
 * enables the account again, but what was deleted stays deleted.
 */
export function moderationRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
  const superadminOnly = requireSuperadmin();
  const router = Router();

  /** Firebase Auth finds whole addresses only, in any case. */
  async function uidOfEmail(email: string): Promise<string> {
    const account = await findAccountByEmail(accounts, email);
    if (!account) throw new HttpError(404, { error: 'not_found', message: 'No account uses that email' });
    return account.uid;
  }

  router.get(
    '/api/admin/activity',
    authenticate,
    superadminOnly,
    asyncHandler(async (req, res) => {
      const { email, ...filters } = parseActivityQuery(req.query);
      const query: ActivityQuery = email === undefined ? filters : { ...filters, uid: await uidOfEmail(email) };
      const page = await listActivity(db, query);
      const uids = [...page.items.map((doc) => doc.uid), ...(query.uid !== undefined ? [query.uid] : [])];
      const [routes, profiles, authProfiles] = await Promise.all([
        resolveRoutes(db, page.items),
        findModerationProfiles(db, uids),
        readAccountProfilesOrNone(accounts, uids, 'moderation activity'),
      ]);
      const cragIdOf = (doc: ActivityDocument) => routes.get(doc.routeId)?.cragId ?? doc.cragId;
      const cragNames = await findCragNames(db, page.items.map(cragIdOf));
      const userOf = (uid: string) => activityUser(uid, profiles.get(uid), authProfiles.get(uid));
      const body: ActivityPage = {
        items: page.items.map((doc) => toActivityItem(
          doc,
          routes.get(doc.routeId),
          cragNames.get(cragIdOf(doc)),
          userOf(doc.uid),
        )),
        nextCursor: page.nextCursor,
      };
      if (query.uid !== undefined) {
        const counts = await countUserWrites(db, query.uid);
        const blockedAt = profiles.get(query.uid)?.blockedAt;
        const account = authProfiles.get(query.uid);
        const author: ActivityAuthor = {
          ...userOf(query.uid),
          commentCount: counts.comments,
          ascentCount: counts.ascents,
          ...(blockedAt ? { blockedAt: blockedAt.toISOString() } : {}),
          ...(account ? { accountDisabled: account.disabled } : {}),
        };
        body.author = author;
      }
      res.json(body);
    }),
  );

  router.post(
    '/api/users/:uid/block',
    authenticate,
    notBlocked,
    superadminOnly,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const uid = parseUserId(req.params.uid);
      if (uid === caller.uid) throw badRequest('You cannot block your own account');
      const [profiles, authProfiles] = await Promise.all([
        findModerationProfiles(db, [uid]),
        readAccountProfilesOrNone(accounts, [uid], 'a user block'),
      ]);
      const user = activityUser(uid, profiles.get(uid), authProfiles.get(uid));
      // First, so the user's next write is refused even if a later step fails.
      await blockUserProfile(db, uid, caller.uid, authProfiles.get(uid)?.name ?? null);
      const deleted = await deleteUserWrites(db, uid);
      let accountDisabled = false;
      if (!accounts) {
        logError('Blocked a user without disabling the account: no Auth directory is configured');
      } else {
        try {
          await accounts.setDisabled(uid, true);
          accountDisabled = true;
        } catch (error) {
          logError('Failed to disable the Firebase account of a blocked user', {}, error);
        }
      }
      await recordAudit(db, req, res, {
        action: 'user.block',
        target: userTarget(user),
        meta: { deletedComments: deleted.comments, deletedAscents: deleted.ascents, accountDisabled },
      });
      const body: UserBlockResult = {
        uid,
        deletedComments: deleted.comments,
        deletedAscents: deleted.ascents,
        accountDisabled,
      };
      res.json(body);
    }),
  );

  // A blocked superadmin cannot unblock anyone, their own account included.
  router.delete(
    '/api/users/:uid/block',
    authenticate,
    notBlocked,
    superadminOnly,
    asyncHandler(async (req, res) => {
      const uid = parseUserId(req.params.uid);
      if (!accounts) {
        logError('Rejected an unblock because no Auth directory is configured');
        throw accountsUnavailable();
      }
      // First, so a failure leaves the user blocked, and unblocking again retries.
      try {
        await accounts.setDisabled(uid, false);
      } catch (error) {
        logError('Failed to enable the Firebase account of an unblocked user', {}, error);
        throw accountsFailed('Could not enable the account');
      }
      const [profiles, authProfiles] = await Promise.all([
        findModerationProfiles(db, [uid]),
        readAccountProfilesOrNone(accounts, [uid], 'a user unblock'),
      ]);
      const user = activityUser(uid, profiles.get(uid), authProfiles.get(uid));
      await unblockUserProfile(db, uid);
      await recordAudit(db, req, res, {
        action: 'user.unblock',
        target: userTarget(user),
      });
      res.status(204).send();
    }),
  );

  return router;
}
