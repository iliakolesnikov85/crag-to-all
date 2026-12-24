import type { MyProfile } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { logError, logInfo } from '../../log/logger';
import {
  deleteUserAccountData,
  isUserBlocked,
  markAccountDeleted,
  saveUserName,
  undoWriteOfDeletedAccount,
  unmarkAccountDeleted,
} from '../../store';
import type { AuthDirectory, IdTokenVerifier } from '../../types';
import { accountsFailed, accountsUnavailable, asyncHandler, blocked, HttpError } from '../errors';
import { bearerAuth, loadedCaller, requireNotBlocked } from '../middleware';
import { parseProfileWrite } from '../validate';
import type { WriteQuota } from '../writeQuota';

/** Lets the user write again after a failed deletion. When this fails too, the mark expires on its own. */
async function liftDeletedMark(db: Db, uid: string): Promise<void> {
  try {
    await unmarkAccountDeleted(db, uid);
  } catch (error) {
    logError('Failed to lift the deleted mark of an account', {}, error);
  }
}

/**
 * The caller's own account: their public name, and deleting the account. It
 * is the user's own data, so neither writes an audit entry. A blocked user
 * changes nothing.
 *
 * A name change goes to Firebase Auth first and then to `user_profiles`,
 * which comments read names from. When Auth fails, neither changes. When the
 * profile write fails, the request fails and saving again puts both in step.
 * `quota` limits how often a user changes their name.
 *
 * A deletion goes the other way: the user's data first, then the Firebase
 * account, so a failure leaves them able to sign in and try again. Both steps
 * can run twice. The account is marked deleted before either step, so an ID
 * token on another device writes nothing more; a failure lifts the mark.
 * A blocked user is refused here too: a deleted account frees its email, so
 * they could sign up with it again under a new, unblocked uid. The block is
 * checked again after the data is gone, for one that landed meanwhile.
 * A superadmin's account is deleted by hand, so the project is never left
 * without one.
 */
export function accountRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
  quota: WriteQuota,
): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
  const router = Router();

  router.put(
    '/api/me/profile',
    authenticate,
    notBlocked,
    quota('profile.update'),
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      const { name } = parseProfileWrite(req.body);
      if (!accounts) {
        logError('Rejected a profile change because no Auth directory is configured');
        throw accountsUnavailable();
      }
      try {
        await accounts.setName(caller.uid, name);
      } catch (error) {
        logError('Failed to set a Firebase Auth display name', {}, error);
        throw accountsFailed('Could not save the name');
      }
      await saveUserName(db, caller.uid, name);
      await undoWriteOfDeletedAccount(db, caller.uid);
      res.locals.auditExempt = true;
      const body: MyProfile = { name };
      res.json(body);
    }),
  );

  router.delete(
    '/api/me',
    authenticate,
    asyncHandler(async (req, res) => {
      const caller = loadedCaller(req);
      // Not `notBlocked`, which refuses a deleted account: a second delete answers like the first.
      if (await isUserBlocked(db, caller.uid)) throw blocked();
      if (caller.superadmin) {
        throw new HttpError(409, {
          error: 'superadmin_account',
          message: 'A superadmin account cannot be deleted here',
        });
      }
      if (!accounts) {
        logError('Rejected an account deletion because no Auth directory is configured');
        throw accountsUnavailable();
      }
      await markAccountDeleted(db, caller.uid);
      try {
        const deleted = await deleteUserAccountData(db, caller.uid);
        if (await isUserBlocked(db, caller.uid)) throw blocked();
        try {
          await accounts.deleteUser(caller.uid);
        } catch (error) {
          logError('Failed to delete a Firebase account after its data', { ...deleted }, error);
          throw new HttpError(502, {
            error: 'account_not_deleted',
            message: 'Your data was deleted, but the account was not. Try again.',
          });
        }
        logInfo('Deleted a user account', { ...deleted });
      } catch (error) {
        await liftDeletedMark(db, caller.uid);
        throw error;
      }
      res.locals.auditExempt = true;
      res.status(204).send();
    }),
  );

  return router;
}
