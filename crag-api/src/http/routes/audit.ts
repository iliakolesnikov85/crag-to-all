import type { AuditEntry, AuditEntryView, AuditPage } from '@crag-to-all/shared-crag';
import type { Db, WithId } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { logWarn } from '../../log/logger';
import { listAuditEntries, listCallerMemberships, type AuditQuery, type AuditScope } from '../../store';
import type { AuthAccountProfile, AuthCaller, AuthDirectory, IdTokenVerifier } from '../../types';
import { profileByUid } from '../accounts';
import { asyncHandler, forbidden } from '../errors';
import { bearerAuth, loadedCaller } from '../middleware';
import { parseAuditQuery } from '../validate';

/**
 * A superadmin reads every entry: no scope. An owner or admin reads the
 * entries of their crags only. Anyone else, or a `cragId` outside their
 * crags, is forbidden. The crag is never looked up, so a 403 does not tell
 * whether it exists.
 */
async function auditScope(db: Db, caller: AuthCaller, query: AuditQuery): Promise<AuditScope | undefined> {
  if (caller.superadmin) return undefined;
  const cragIds = (await listCallerMemberships(db, caller)).map((row) => row.cragId);
  if (cragIds.length === 0) throw forbidden();
  if (query.cragId !== undefined && !cragIds.includes(query.cragId)) throw forbidden();
  return { cragIds };
}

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

/**
 * The audit trail, newest first. A superadmin reads every crag's entries, an
 * owner or admin those of their own crags.
 */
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
    asyncHandler(async (req, res) => {
      const query = parseAuditQuery(req.query);
      const scope = await auditScope(db, loadedCaller(req), query);
      const page = await listAuditEntries(db, query, scope);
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
