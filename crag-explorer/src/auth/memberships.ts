import type { CragMemberRole } from '@crag-to-all/shared-crag';
import { ApiError, readRequestId } from '../api/apiError';
import { apiUrl } from '../api/apiUrl';

const MEMBERSHIPS_PATH = '/api/me/memberships';

function isMemberRole(role: unknown): role is CragMemberRole {
  return role === 'owner' || role === 'admin';
}

/** Crag id → role for the signed-in user. Called once, with the new ID token. */
export async function readMemberships(idToken: string): Promise<Record<string, CragMemberRole>> {
  const response = await fetch(apiUrl(MEMBERSHIPS_PATH), {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!response.ok) {
    throw new ApiError(
      `Failed to read crag membership (${response.status})`,
      response.status,
      readRequestId(response),
    );
  }
  const body = (await response.json()) as { memberships?: unknown };
  if (!Array.isArray(body.memberships)) {
    throw new Error('Crag membership returned an unexpected response');
  }
  const roles: Record<string, CragMemberRole> = {};
  for (const entry of body.memberships) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Crag membership returned an unexpected response');
    }
    const row = entry as { cragId?: unknown; role?: unknown };
    if (typeof row.cragId !== 'string' || !isMemberRole(row.role)) {
      throw new Error('Crag membership returned an unexpected response');
    }
    roles[row.cragId] = row.role;
  }
  return roles;
}
