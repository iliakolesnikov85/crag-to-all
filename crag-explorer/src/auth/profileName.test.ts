import { describe, expect, it, vi } from 'vitest';
import { updateMyProfile } from '../api/profile';
import { applySavedDisplayName } from './firebaseAuth';
import { saveDisplayName } from './profileName';

vi.mock('../api/profile', () => ({
  updateMyProfile: vi.fn(async () => ({ name: 'Ada' })),
}));

vi.mock('./firebaseAuth', () => ({
  applySavedDisplayName: vi.fn(async () => undefined),
}));

describe('saveDisplayName', () => {
  it('saves the name through the API, then shows the name the API saved', async () => {
    await saveDisplayName('  Ada  ');

    expect(updateMyProfile).toHaveBeenCalledWith('  Ada  ');
    expect(applySavedDisplayName).toHaveBeenCalledWith('Ada');
  });

  it('leaves the shown name as it was when the API fails', async () => {
    const failure = new Error('api down');
    vi.mocked(updateMyProfile).mockRejectedValueOnce(failure);
    vi.mocked(applySavedDisplayName).mockClear();

    await expect(saveDisplayName('Ada')).rejects.toBe(failure);

    expect(applySavedDisplayName).not.toHaveBeenCalled();
  });
});
