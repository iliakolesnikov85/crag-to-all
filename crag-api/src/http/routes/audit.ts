import type { AuditEntry, AuditEntryView, AuditPage } from '@crag-to-all/shared-crag';
import type { Db, WithId } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { logWarn } from '../../log/logger';
import { listAuditEntries } from '../../store';
import type { AuthAccountProfile, AuthDirectory, IdTokenVerifier } from '../../types';
import { profileByUid } from '../accounts';
import { asyncHandler } from '../errors';
import { bearerAuth, requireSuperadmin } from '../middleware';
import { parseAuditQuery } from '../validate';

/**
 * Current Auth profiles of the entries' user actors. Empty when there is no
 * directory or it fails: the entry still names the actor's uid and email.
 */
async function actorProfiles(
  entries: ReadonlyArray<WithId<AuditEntry>>,
  directory: AuthDirectory | undefined,
): Promise<Map<string, AuthAccountProfile>> {
  const uids = [...new Set(entries.flatMap(({ actor }) => (actor.type === 'user' ? [actor.uid] : [])))];
  if (uids.length === 0 || !directory) return new Map();
  try {
    return profileByUid(await directory.getByUids(uids));
  } catch (error) {
    logWarn('Failed to read Auth profiles for audit entries', { uids: uids.length }, error);
    return new Map();
  }
}

function toEntryView(
  entry: WithId<AuditEntry>,
  profiles: ReadonlyMap<string, AuthAccountProfile>,
): AuditEntryView {
  const { _id, ts, ...rest } = entry;
  const profile = entry.actor.type === 'user' ? profiles.get(entry.actor.uid) : undefined;
  return {
    ...rest,
    id: _id.toHexString(),
    ts: ts.toISOString(),
    actorAccount: profile ? { email: profile.email, name: profile.name } : null,
  };
}

/** The audit trail, newest first, for the superadmin. */
export function auditRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  accounts: AuthDirectory | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const router = Router();

  router.get(
    '/api/audit',
    authenticate,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const page = await listAuditEntries(db, parseAuditQuery(req.query));
      const profiles = await actorProfiles(page.entries, accounts);
      const body: AuditPage = {
        entries: page.entries.map((entry) => toEntryView(entry, profiles)),
        nextCursor: page.nextCursor,
      };
      res.json(body);
    }),
  );

  return router;
}
