import type { Db, UserProfileDocument } from '@crag-to-all/shared-firebase';
import { now, userProfilesCol } from './collections';

/** What moderation reads of a profile. */
export type ModerationProfile = Pick<UserProfileDocument, '_id' | 'name' | 'blockedAt'>;

/**
 * Creates the user's profile the first time they write something others see,
 * with the name their ID token carries. An existing profile is left as it is:
 * a token can be up to an hour older than a name saved since.
 */
export async function ensureUserProfile(db: Db, uid: string, name: string | null): Promise<void> {
  const timestamp = now();
  await userProfilesCol(db).updateOne(
    { _id: uid },
    { $setOnInsert: { name, createdAt: timestamp, updatedAt: timestamp } },
    { upsert: true },
  );
}

/** Saves the name the user chose. Null clears it. Creates the profile when there is none. */
export async function saveUserName(db: Db, uid: string, name: string | null): Promise<void> {
  const timestamp = now();
  await userProfilesCol(db).updateOne(
    { _id: uid },
    { $set: { name, updatedAt: timestamp }, $setOnInsert: { createdAt: timestamp } },
    { upsert: true },
  );
}

/** Saved names by uid. A user with no profile is left out. */
export async function findUserNames(db: Db, uids: readonly string[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(uids)];
  if (unique.length === 0) return new Map();
  const docs = await userProfilesCol(db)
    .find({ _id: { $in: unique } }, { projection: { name: 1 } })
    .toArray();
  return new Map(docs.map((doc) => [doc._id, doc.name ?? null]));
}

/** Names and block marks by uid. A user with no profile is left out. */
export async function findModerationProfiles(
  db: Db,
  uids: readonly string[],
): Promise<Map<string, ModerationProfile>> {
  const unique = [...new Set(uids)];
  if (unique.length === 0) return new Map();
  const docs = await userProfilesCol(db)
    .find({ _id: { $in: unique } }, { projection: { name: 1, blockedAt: 1 } })
    .toArray();
  return new Map(docs.map((doc) => [doc._id, {
    _id: doc._id,
    name: doc.name ?? null,
    ...(doc.blockedAt ? { blockedAt: doc.blockedAt } : {}),
  }]));
}

export async function isUserBlocked(db: Db, uid: string): Promise<boolean> {
  const doc = await userProfilesCol(db).findOne(
    { _id: uid, blockedAt: { $exists: true } },
    { projection: { _id: 1 } },
  );
  return doc !== null;
}

/**
 * Marks the user blocked by `blockedBy`. When there is no profile, creates it
 * with `name`, their Auth name: `ensureUserProfile` leaves an existing profile
 * as it is, so a profile made here keeps its name after an unblock.
 */
export async function blockUserProfile(
  db: Db,
  uid: string,
  blockedBy: string,
  name: string | null,
): Promise<void> {
  const timestamp = now();
  await userProfilesCol(db).updateOne(
    { _id: uid },
    {
      $set: { blockedAt: timestamp, blockedBy, updatedAt: timestamp },
      $setOnInsert: { name, createdAt: timestamp },
    },
    { upsert: true },
  );
}

/** Clears the block. A user with no profile was never blocked. */
export async function unblockUserProfile(db: Db, uid: string): Promise<void> {
  await userProfilesCol(db).updateOne(
    { _id: uid },
    { $unset: { blockedAt: '', blockedBy: '' }, $set: { updatedAt: now() } },
  );
}
