import type { MyProfile } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { logError } from '../../log/logger';
import { saveUserName } from '../../store';
import type { AuthDirectory, IdTokenVerifier } from '../../types';
import { accountsFailed, accountsUnavailable, asyncHandler } from '../errors';
import { bearerAuth, loadedCaller, requireNotBlocked } from '../middleware';
import { parseProfileWrite } from '../validate';
import type { WriteQuota } from '../writeQuota';

/**
 * The caller's public profile. A name change goes to Firebase Auth first and
 * then to `user_profiles`, which comments read names from. When Auth fails,
 * neither changes. When the profile write fails, the request fails and
 * saving again puts both in step. A profile is the user's own data, so no
 * audit entry is written. A blocked user changes nothing, and `quota`
 * limits how often a user changes their name.
 */
export function profileRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
  quota: WriteQuota,
): Router {
  const authenticate = bearerAuth(auth, false);
  const router = Router();

  router.put(
    '/api/me/profile',
    authenticate,
    requireNotBlocked(db),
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
      res.locals.auditExempt = true;
      const body: MyProfile = { name };
      res.json(body);
    }),
  );

  return router;
}
