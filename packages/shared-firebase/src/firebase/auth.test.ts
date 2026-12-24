import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirebaseUserByEmail, getFirebaseUsersByUid } from './auth';

const auth = vi.hoisted(() => ({
  getUserByEmail: vi.fn(),
  getUsers: vi.fn(),
}));

vi.mock('firebase-admin/auth', () => ({ getAuth: () => auth }));

function authError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

describe('findFirebaseUserByEmail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('reads the account of the address, in lower case', async () => {
    auth.getUserByEmail.mockResolvedValue({
      uid: 'u1',
      email: 'clara@example.com',
      emailVerified: true,
      displayName: ' Clara ',
      disabled: true,
    });

    expect(await findFirebaseUserByEmail(' Clara@Example.com ')).toEqual({
      uid: 'u1',
      email: 'clara@example.com',
      emailVerified: true,
      name: 'Clara',
      disabled: true,
    });
    expect(auth.getUserByEmail).toHaveBeenCalledWith('clara@example.com');
  });

  it('finds no account for an address no one uses, or for a part of one', async () => {
    auth.getUserByEmail.mockRejectedValueOnce(authError('auth/user-not-found'));
    auth.getUserByEmail.mockRejectedValueOnce(authError('auth/invalid-email'));

    expect(await findFirebaseUserByEmail('nobody@example.com')).toBeNull();
    expect(await findFirebaseUserByEmail('gmail.com')).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('throws when Auth fails', async () => {
    auth.getUserByEmail.mockRejectedValue(authError('auth/internal-error'));

    await expect(findFirebaseUserByEmail('clara@example.com')).rejects.toThrow('auth/internal-error');
  });
});

describe('getFirebaseUsersByUid', () => {
  it('says whether each account is disabled', async () => {
    auth.getUsers.mockResolvedValue({
      users: [
        { uid: 'u1', email: 'a@example.com', emailVerified: true, disabled: false },
        { uid: 'u2', email: 'b@example.com', emailVerified: false, disabled: true },
      ],
    });

    const profiles = await getFirebaseUsersByUid(['u1', 'u2']);

    expect(profiles.map(({ uid, disabled }) => ({ uid, disabled }))).toEqual([
      { uid: 'u1', disabled: false },
      { uid: 'u2', disabled: true },
    ]);
  });
});
