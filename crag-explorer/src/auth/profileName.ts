import { updateMyProfile } from '../api/profile';
import { applySavedDisplayName } from './firebaseAuth';

/**
 * Saves the signed-in user's name through crag-api, which writes it to
 * Firebase Auth and to the profile others see next to the user's comments.
 * Kept apart from firebaseAuth, which the API client already imports.
 */
export async function saveDisplayName(displayName: string): Promise<void> {
  const saved = await updateMyProfile(displayName);
  await applySavedDisplayName(saved.name);
}
