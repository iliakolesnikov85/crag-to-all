import type { Db } from '@crag-to-all/shared-firebase';
import { now, userProfilesCol } from './collections';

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
