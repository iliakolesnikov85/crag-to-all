import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, requestUrl } from '../test/helpers';
import { ApiError } from './apiError';
import { getAccessToken } from './auth';
import { deleteMyAccount, updateMyProfile } from './profile';

vi.mock('./auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => 'token-1'),
}));

afterEach(() => {
  vi.mocked(getAccessToken).mockResolvedValue('token-1');
});

describe('updateMyProfile', () => {
  it('sends the trimmed name with the signed-in token and returns the saved one', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ name: 'Ada' }));

    await expect(updateMyProfile('  Ada  ')).resolves.toEqual({ name: 'Ada' });

    const [input, init] = vi.mocked(fetch).mock.calls[0];
    expect(requestUrl(input)).toBe('/api/me/profile');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Ada' });
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('sends null for a blank name', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ name: null }));

    await expect(updateMyProfile('   ')).resolves.toEqual({ name: null });

    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ name: null });
  });

  it('throws an ApiError for an error status and rejects an unexpected body', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'accounts_failed', message: 'Could not save the name' }, 502));
    const failure = await updateMyProfile('Ada').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 502, code: 'accounts_failed', message: 'Could not save the name' });

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ name: 42 }));
    await expect(updateMyProfile('Ada')).rejects.toThrow(/unexpected response/);
  });
});

describe('deleteMyAccount', () => {
  it('sends a DELETE with the signed-in token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(deleteMyAccount()).resolves.toBeUndefined();

    const [input, init] = vi.mocked(fetch).mock.calls[0];
    expect(requestUrl(input)).toBe('/api/me');
    expect(init?.method).toBe('DELETE');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('throws an ApiError for an error status', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'superadmin_account', message: 'Not here' }, 409));

    await expect(deleteMyAccount()).rejects.toMatchObject({ status: 409, code: 'superadmin_account', message: 'Not here' });
  });
});
