import { logError, logWarn } from '../log/logger';
import type { AuthAccountProfile, AuthDirectory, CragMemberResponse, CragMemberView } from '../types';
import {
  accountsFailed,
  accountsUnavailable,
  HttpError,
} from './errors';

const VERIFIED_ACCOUNT_MISSING = 'No verified account uses that email';

function verifiedAccountMissing(): HttpError {
  return new HttpError(404, {
    error: 'not_found',
    message: VERIFIED_ACCOUNT_MISSING,
  });
}

export function profileByUid(profiles: readonly AuthAccountProfile[]): Map<string, AuthAccountProfile> {
  return new Map(profiles.map((profile) => [profile.uid, profile]));
}

/**
 * Current Auth profiles of these uids, for labels. Empty when there is no
 * directory or it fails, which is only logged: `purpose` names the caller in
 * the warning. A user with no Auth account is left out.
 */
export async function readAccountProfilesOrNone(
  directory: AuthDirectory | undefined,
  uids: readonly string[],
  purpose: string,
): Promise<Map<string, AuthAccountProfile>> {
  const unique = [...new Set(uids)];
  if (unique.length === 0 || !directory) return new Map();
  try {
    return profileByUid(await directory.getByUids(unique));
  } catch (error) {
    logWarn(`Failed to read Auth profiles for ${purpose}`, { uids: unique.length }, error);
    return new Map();
  }
}

/** Adds Auth name and email. A missing directory, or a missing user, leaves both null. */
export async function attachAccountProfiles(
  members: readonly CragMemberResponse[],
  directory: AuthDirectory | undefined,
): Promise<CragMemberView[]> {
  if (members.length === 0) return [];
  if (!directory) {
    return members.map((member) => ({ ...member, email: null, name: null }));
  }
  let profiles: AuthAccountProfile[];
  try {
    profiles = await directory.getByUids(members.map((member) => member.userId));
  } catch (error) {
    logError('Failed to read Auth profiles for crag members', {}, error);
    throw accountsFailed();
  }
  const byUid = profileByUid(profiles);
  return members.map((member) => {
    const profile = byUid.get(member.userId);
    return {
      userId: member.userId,
      role: member.role,
      email: profile?.email ?? null,
      name: profile?.name ?? null,
    };
  });
}

/**
 * Exact email lookup, verified or not. Null when no account uses the address.
 * No directory is 503, and a failed lookup 502.
 */
export async function findAccountByEmail(
  directory: AuthDirectory | undefined,
  email: string,
): Promise<AuthAccountProfile | null> {
  if (!directory) {
    logError('Rejected an account lookup because no Auth directory is configured');
    throw accountsUnavailable();
  }
  try {
    return await directory.findByEmail(email);
  } catch (error) {
    logError('Failed to look up a Firebase account by email', {}, error);
    throw accountsFailed();
  }
}

/**
 * Exact email lookup. Missing and unverified accounts share one 404
 * so the response does not reveal an unverified account.
 */
export async function lookupVerifiedAccount(
  directory: AuthDirectory | undefined,
  email: string,
): Promise<{ uid: string; email: string; name: string | null }> {
  const profile = await findAccountByEmail(directory, email);
  if (!profile || profile.emailVerified !== true || !profile.email) {
    throw verifiedAccountMissing();
  }
  return { uid: profile.uid, email: profile.email, name: profile.name };
}
