import type { Db } from '@crag-to-all/shared-firebase';
import { accountDeleted } from '../http/errors';
import { deleteUserWrites, type UserWriteCounts } from './activity';
import { auditCol, deletedAccountsCol, membersCol, now, userProfilesCol } from './collections';

/** An ID token is valid for an hour. The second hour covers a slow delete and clock drift. */
const DELETED_MARK_MS = 2 * 60 * 60 * 1000;

/** What deleting one account removed. */
export interface DeletedAccountCounts extends UserWriteCounts {
  memberships: number;
  /** Audit entries that lost the user's email, name, or text. */
  auditEntries: number;
}

/**
 * Deletes what one user stored: comments, ascents, crag roles, and the
 * profile. Audit entries stay, as the history of the crags, but lose the
 * user's email, the label that names them in a block or an unblock, and their
 * name and text in the copy of a post a moderator deleted. Safe to run again
 * after a failure. A profile blocked meanwhile stays, since the
 * block mark is on it. `rate_limits` counters expire on their own.
 */
export async function deleteUserAccountData(db: Db, uid: string): Promise<DeletedAccountCounts> {
  const [writes, memberships, asActor, asTarget, deletedComments, deletedAscents] = await Promise.all([
    deleteUserWrites(db, uid),
    membersCol(db).deleteMany({ userId: uid }),
    auditCol(db).updateMany(
      { 'actor.uid': uid, 'actor.email': { $ne: null } },
      { $set: { 'actor.email': null } },
    ),
    auditCol(db).updateMany(
      { 'target.id': uid, 'target.type': 'user', 'target.label': { $exists: true } },
      { $unset: { 'target.label': '' } },
    ),
    auditCol(db).updateMany(
      { action: 'comment.delete', 'snapshot.author.uid': uid },
      { $set: { 'snapshot.author.name': null }, $unset: { 'snapshot.comment': '' } },
    ),
    auditCol(db).updateMany(
      { action: 'ascent.delete', 'snapshot.uid': uid },
      { $unset: { 'snapshot.comment': '' } },
    ),
    userProfilesCol(db).deleteOne({ _id: uid, blockedAt: { $exists: false } }),
  ]);
  return {
    ...writes,
    memberships: memberships.deletedCount,
    auditEntries: [asActor, asTarget, deletedComments, deletedAscents]
      .reduce((total, result) => total + result.modifiedCount, 0),
  };
}

/**
 * Marks the account deleted, so its writes are refused. Set it before the data
 * is deleted: a write saved after that then finds the mark and undoes itself.
 */
export async function markAccountDeleted(db: Db, uid: string): Promise<void> {
  await deletedAccountsCol(db).updateOne(
    { _id: uid },
    { $set: { expiresAt: new Date(now().getTime() + DELETED_MARK_MS) } },
    { upsert: true },
  );
}

/** Lifts the mark when the Firebase account was not deleted after all. */
export async function unmarkAccountDeleted(db: Db, uid: string): Promise<void> {
  await deletedAccountsCol(db).deleteOne({ _id: uid });
}

export async function isAccountDeleted(db: Db, uid: string): Promise<boolean> {
  return (await deletedAccountsCol(db).findOne({ _id: uid }, { projection: { _id: 1 } })) !== null;
}

/**
 * Call after saving something for the user. When they deleted their account
 * while the request ran, removes what it saved and refuses the request.
 */
export async function undoWriteOfDeletedAccount(db: Db, uid: string): Promise<void> {
  if (!(await isAccountDeleted(db, uid))) return;
  await deleteUserAccountData(db, uid);
  throw accountDeleted();
}
