import type { MyProfile } from '@crag-to-all/shared-crag';
import { apiFetch, readApiError } from './client';

const ACCOUNT_PATH = '/api/me';
const PROFILE_PATH = '/api/me/profile';

function readProfile(body: unknown): MyProfile {
  if (typeof body === 'object' && body !== null && 'name' in body) {
    const { name } = body as { name: unknown };
    if (name === null || typeof name === 'string') return { name };
  }
  throw new Error('Profile returned an unexpected response');
}

/**
 * Saves the signed-in user's name. crag-api sets it in Firebase Auth and in
 * the profile that comments show. A blank name clears it.
 */
export async function updateMyProfile(name: string): Promise<MyProfile> {
  const response = await apiFetch(PROFILE_PATH, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim() || null }),
  });
  if (!response.ok) {
    throw await readApiError(response, `Failed to save the name (${response.status})`);
  }
  return readProfile(await response.json());
}

/** Deletes the signed-in user's account with their ascents, comments, and crag roles. */
export async function deleteMyAccount(): Promise<void> {
  const response = await apiFetch(ACCOUNT_PATH, { method: 'DELETE' });
  if (!response.ok) {
    throw await readApiError(response, `Failed to delete the account (${response.status})`);
  }
}
