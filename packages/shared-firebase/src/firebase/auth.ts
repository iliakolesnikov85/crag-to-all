import { getAuth, type DecodedIdToken, type UserRecord } from 'firebase-admin/auth';

const AUTH_GET_USERS_LIMIT = 100;
const USER_NOT_FOUND = 'auth/user-not-found';
/**
 * Codes of an email lookup that finds no account. The Admin SDK refuses a
 * string that is not an address with `auth/invalid-email` before it asks
 * the server, and a part of an address, such as `gmail.com`, is one.
 */
const NO_ACCOUNT_FOR_EMAIL: ReadonlySet<string> = new Set([USER_NOT_FOUND, 'auth/invalid-email']);

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function profileFromUser(user: UserRecord): FirebaseAuthProfile {
  return {
    uid: user.uid,
    email: blankToNull(user.email),
    emailVerified: user.emailVerified === true,
    name: blankToNull(user.displayName),
    disabled: user.disabled === true,
  };
}

function authErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const { code } = error as { code: unknown };
  return typeof code === 'string' ? code : undefined;
}

/** Firebase Auth profile used to label a crag member or resolve an email. */
export interface FirebaseAuthProfile {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  /** True when the account cannot sign in. */
  disabled: boolean;
}

/** Checks a Firebase ID token and returns its claims. Emulator tokens verify when `FIREBASE_AUTH_EMULATOR_HOST` is set. */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  return getAuth().verifyIdToken(idToken);
}

/** Exact email lookup. Null when Firebase Auth has no user with that address, or it is no address. */
export async function findFirebaseUserByEmail(email: string): Promise<FirebaseAuthProfile | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  try {
    return profileFromUser(await getAuth().getUserByEmail(normalized));
  } catch (error) {
    if (NO_ACCOUNT_FOR_EMAIL.has(authErrorCode(error) ?? '')) return null;
    console.error('Failed to look up a Firebase user by email:', error);
    throw error;
  }
}

/** Reads Auth profiles for these uids. Missing users are omitted. At most 100 uids per Auth call. */
export async function getFirebaseUsersByUid(uids: readonly string[]): Promise<FirebaseAuthProfile[]> {
  const unique = [...new Set(uids.map((uid) => uid.trim()).filter((uid) => uid.length > 0))];
  if (unique.length === 0) return [];
  const auth = getAuth();
  const profiles: FirebaseAuthProfile[] = [];
  try {
    for (let index = 0; index < unique.length; index += AUTH_GET_USERS_LIMIT) {
      const chunk = unique.slice(index, index + AUTH_GET_USERS_LIMIT);
      const result = await auth.getUsers(chunk.map((uid) => ({ uid })));
      for (const user of result.users) {
        profiles.push(profileFromUser(user));
      }
    }
  } catch (error) {
    console.error('Failed to read Firebase users by uid:', error);
    throw error;
  }
  return profiles;
}

/** Sets the Auth display name of one user. Null removes it. */
export async function setFirebaseUserName(uid: string, name: string | null): Promise<void> {
  try {
    await getAuth().updateUser(uid, { displayName: name });
  } catch (error) {
    console.error('Failed to set a Firebase user name:', error);
    throw error;
  }
}

/**
 * Disables or enables one user's account. A disabled account cannot sign in
 * or refresh its ID token, but a token it already holds verifies until it
 * expires, within the hour. An account that is gone is left as it is.
 */
export async function setFirebaseUserDisabled(uid: string, disabled: boolean): Promise<void> {
  try {
    await getAuth().updateUser(uid, { disabled });
  } catch (error) {
    if (authErrorCode(error) === USER_NOT_FOUND) return;
    console.error('Failed to disable or enable a Firebase user:', error);
    throw error;
  }
}

/** Deletes one user's account. An account that is already gone counts as deleted. */
export async function deleteFirebaseUser(uid: string): Promise<void> {
  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    if (authErrorCode(error) === USER_NOT_FOUND) return;
    console.error('Failed to delete a Firebase user:', error);
    throw error;
  }
}

/**
 * Sets the custom claim `superadmin` to the boolean `true` for one user.
 * Other custom claims are kept. Call `initializeFirebase(false)` first.
 * This is not used by HTTP handlers. The user's current ID token stays old
 * until they sign in again or the client calls `getIdToken(true)`.
 */
export async function setSuperadminClaim(uid: string): Promise<{ projectId: string }> {
  const trimmed = uid.trim();
  if (!trimmed) {
    throw new Error('A Firebase uid is required to set the superadmin claim.');
  }
  const auth = getAuth();
  const user = await auth.getUser(trimmed);
  await auth.setCustomUserClaims(trimmed, {
    ...(user.customClaims ?? {}),
    superadmin: true,
  });
  const updated = await auth.getUser(trimmed);
  if (updated.customClaims?.superadmin !== true) {
    throw new Error(`Custom claim superadmin was not stored as boolean true for ${trimmed}`);
  }
  return { projectId: auth.app.options.projectId ?? '' };
}
