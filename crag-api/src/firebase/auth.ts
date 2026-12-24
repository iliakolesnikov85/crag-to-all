import { PROFILE_NAME_MAX_LENGTH } from '@crag-to-all/shared-crag';
import {
  deleteFirebaseUser,
  findFirebaseUserByEmail,
  getFirebaseUsersByUid,
  setFirebaseUserDisabled,
  setFirebaseUserName,
  verifyFirebaseIdToken,
} from '@crag-to-all/shared-firebase';
import type { AuthCaller, AuthDirectory, IdTokenVerifier } from '../types';

interface VerifiedIdTokenClaims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  /** The account's display name when the token was issued. */
  name?: unknown;
  /** Custom claim. Only the JSON boolean `true` is a superadmin. */
  superadmin?: unknown;
}

function tokenName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, PROFILE_NAME_MAX_LENGTH).trim();
}

export function toAuthCaller(decoded: VerifiedIdTokenClaims): AuthCaller {
  const email = typeof decoded.email === 'string' ? decoded.email.trim() : '';
  const name = tokenName(decoded.name);
  return {
    uid: decoded.uid,
    email: email.length > 0 ? email : null,
    emailVerified: decoded.email_verified === true,
    ...(name ? { name } : {}),
    superadmin: decoded.superadmin === true,
  };
}

export function createFirebaseIdTokenVerifier(): IdTokenVerifier {
  return {
    async verifyIdToken(idToken) {
      return toAuthCaller(await verifyFirebaseIdToken(idToken));
    },
  };
}

export function createFirebaseAuthDirectory(): AuthDirectory {
  return {
    findByEmail(email) {
      return findFirebaseUserByEmail(email);
    },
    getByUids(uids) {
      return getFirebaseUsersByUid(uids);
    },
    setName(uid, name) {
      return setFirebaseUserName(uid, name);
    },
    setDisabled(uid, disabled) {
      return setFirebaseUserDisabled(uid, disabled);
    },
    deleteUser(uid) {
      return deleteFirebaseUser(uid);
    },
  };
}
