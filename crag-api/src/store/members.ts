import type { CragMemberRole } from '@crag-to-all/shared-crag';
import type { CragMemberDocument, Db, Filter } from '@crag-to-all/shared-firebase';
import { forbidden, isDuplicateKeyError, notFound } from '../http/errors';
import type { AuthCaller, CragMemberResponse } from '../types';
import { canReadCrag } from './access';
import { cragsCol, membersCol } from './collections';

/**
 * The crag must exist. Explorer and extracted crags both have members.
 * A hidden crag is not found when this caller cannot read it.
 */
async function requireReadableCrag(db: Db, cragId: string, caller: AuthCaller): Promise<void> {
  const crag = await cragsCol(db).findOne(
    { _id: cragId },
    { projection: { published: 1 } },
  );
  if (!crag) throw notFound('crag');
  if (!(await canReadCrag(db, crag, caller))) throw notFound('crag');
}

async function requireMemberRole(
  db: Db,
  cragId: string,
  caller: AuthCaller,
  roles: readonly CragMemberRole[],
): Promise<void> {
  await requireReadableCrag(db, cragId, caller);
  if (caller.superadmin) return;
  const member = await membersCol(db).findOne(
    { cragId, userId: caller.uid },
    { projection: { role: 1 } },
  );
  if (!member || !roles.includes(member.role)) {
    throw forbidden();
  }
}

/** Superadmin, owner, or admin of this crag. A user with no row is forbidden. */
function requireMemberReader(db: Db, cragId: string, caller: AuthCaller): Promise<void> {
  return requireMemberRole(db, cragId, caller, ['owner', 'admin']);
}

/** Superadmin or an owner of this crag. An admin, or a user with no row, is forbidden. */
function requireMemberManager(db: Db, cragId: string, caller: AuthCaller): Promise<void> {
  return requireMemberRole(db, cragId, caller, ['owner']);
}

/**
 * An owner may set `admin` only, and may not change an existing owner, including themselves.
 * A superadmin may set either role.
 */
function assertCanSetRole(
  caller: AuthCaller,
  role: CragMemberRole,
  existingRole: CragMemberRole | undefined,
): void {
  if (caller.superadmin) return;
  if (role !== 'admin' || existingRole === 'owner') {
    throw forbidden();
  }
}

/** An owner may remove an admin only. A superadmin may remove either role. */
function assertCanRemove(caller: AuthCaller, existingRole: CragMemberRole): void {
  if (caller.superadmin) return;
  if (existingRole !== 'admin') {
    throw forbidden();
  }
}

async function saveMemberRole(
  db: Db,
  cragId: string,
  userId: string,
  role: CragMemberRole,
  caller: AuthCaller,
): Promise<void> {
  if (caller.superadmin) {
    await membersCol(db).updateOne({ cragId, userId }, { $set: { role } }, { upsert: true });
    return;
  }
  // An owner row never matches, so a promotion after the role check is not overwritten.
  const notOwner: Filter<CragMemberDocument> = { cragId, userId, role: { $ne: 'owner' } };
  try {
    await membersCol(db).updateOne(notOwner, { $set: { role } }, { upsert: true });
  } catch (error) {
    // The upsert tried to insert because the row did not match: it is an owner now, or another
    // request just created it.
    if (!isDuplicateKeyError(error)) throw error;
    const updated = await membersCol(db).updateOne(notOwner, { $set: { role } });
    if (updated.matchedCount === 0) throw forbidden();
  }
}

export interface SavedMember {
  member: CragMemberResponse;
  previousRole: CragMemberRole | null;
}

/** Every membership for this caller, ordered by crag id. Any signed-in user may read their own rows. */
export async function listCallerMemberships(
  db: Db,
  caller: AuthCaller,
): Promise<Array<{ cragId: string; role: CragMemberRole }>> {
  const docs = await membersCol(db)
    .find({ userId: caller.uid }, { projection: { _id: 0, cragId: 1, role: 1 } })
    .sort({ cragId: 1 })
    .toArray();
  return docs.flatMap((doc) => (
    doc.role === 'owner' || doc.role === 'admin'
      ? [{ cragId: doc.cragId, role: doc.role }]
      : []
  ));
}

/** Admin, owner, or superadmin. Returns `{ userId, role }` for this crag, ordered by user id. */
export async function listMembers(
  db: Db,
  cragId: string,
  caller: AuthCaller,
): Promise<CragMemberResponse[]> {
  await requireMemberReader(db, cragId, caller);
  const docs = await membersCol(db)
    .find({ cragId }, { projection: { _id: 0, userId: 1, role: 1 } })
    .sort({ userId: 1 })
    .toArray();
  return docs.map((doc) => ({ userId: doc.userId, role: doc.role }));
}

/**
 * Upserts one membership. An owner can write `admin` only, and cannot change an owner.
 * Returns the saved row and the role it had before, or null for a new row.
 */
export async function upsertMember(
  db: Db,
  cragId: string,
  userId: string,
  role: CragMemberRole,
  caller: AuthCaller,
): Promise<SavedMember> {
  await requireMemberManager(db, cragId, caller);
  const existing = await membersCol(db).findOne(
    { cragId, userId },
    { projection: { role: 1 } },
  );
  assertCanSetRole(caller, role, existing?.role);
  await saveMemberRole(db, cragId, userId, role, caller);
  return { member: { userId, role }, previousRole: existing?.role ?? null };
}

/**
 * Removes one membership. A missing row is 404. An owner cannot remove an owner.
 * Returns the role the row had.
 */
export async function deleteMember(
  db: Db,
  cragId: string,
  userId: string,
  caller: AuthCaller,
): Promise<CragMemberRole> {
  await requireMemberManager(db, cragId, caller);
  const existing = await membersCol(db).findOne(
    { cragId, userId },
    { projection: { role: 1 } },
  );
  if (!existing) throw notFound('member');
  assertCanRemove(caller, existing.role);
  const deleted = await membersCol(db).deleteOne({ cragId, userId });
  if (deleted.deletedCount === 0) throw notFound('member');
  return existing.role;
}

export { requireMemberManager };
