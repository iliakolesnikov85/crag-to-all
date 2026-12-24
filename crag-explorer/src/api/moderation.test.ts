import type { ActivityAscent, ActivityComment } from '@crag-to-all/shared-crag';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, requestUrl } from '../test/helpers';
import { ApiError } from './apiError';
import { getAccessToken } from './auth';
import {
  activityFiltersToSearch,
  blockUser,
  listActivity,
  readActivityFilters,
  unblockUser,
} from './moderation';

vi.mock('./auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => 'token-1'),
}));

const comment: ActivityComment = {
  kind: 'comment',
  id: '0123456789abcdef01234567',
  createdAt: '2026-12-15T09:00:00.000Z',
  updatedAt: '2026-12-15T09:00:00.000Z',
  author: { uid: 'u1', name: 'Clara', email: 'clara@example.com', blocked: false },
  route: { id: 'r1', name: 'Classic', sectorName: 'Main Wall', cragId: 'roshka', cragName: 'Roshka' },
  comment: 'Buy cheap pills',
};

const ascent: ActivityAscent = {
  kind: 'ascent',
  id: '0123456789abcdef01234568',
  createdAt: '2026-12-14T18:00:00.000Z',
  updatedAt: '2026-12-14T18:00:00.000Z',
  author: { uid: 'u2', name: null, email: null, blocked: true },
  route: { id: null, name: null, sectorName: null, cragId: 'gone', cragName: null },
  date: '2026-12-14',
  type: 'flash',
};

function lastRequest(): { url: string; init: RequestInit | undefined } {
  const { calls } = vi.mocked(fetch).mock;
  const [input, init] = calls[calls.length - 1]!;
  return { url: requestUrl(input), init };
}

afterEach(() => {
  vi.mocked(getAccessToken).mockReset();
  vi.mocked(getAccessToken).mockResolvedValue('token-1');
});

describe('listActivity', () => {
  it('reads one author\'s page from a cursor', async () => {
    const author = { ...comment.author, commentCount: 1, ascentCount: 0 };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [comment], nextCursor: 'next', author }));

    await expect(listActivity({ uid: 'u 1' }, 'abc_1')).resolves.toEqual({ items: [comment], nextCursor: 'next', author });

    const url = new URL(lastRequest().url, 'http://test');
    expect(url.pathname).toBe('/api/admin/activity');
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '20', uid: 'u 1', cursor: 'abc_1' });
  });

  it('asks for everyone\'s first page without uid or cursor', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [ascent], nextCursor: null }));

    await expect(listActivity({}, null)).resolves.toEqual({ items: [ascent], nextCursor: null });

    expect(Object.fromEntries(new URL(lastRequest().url, 'http://test').searchParams)).toEqual({ limit: '20' });
  });

  it('asks by email, and for a day as the bounds of the local day', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null }));

    await listActivity({ email: 'bot@spam.example', day: '2026-12-15' }, null);

    expect(Object.fromEntries(new URL(lastRequest().url, 'http://test').searchParams)).toEqual({
      limit: '20',
      email: 'bot@spam.example',
      from: new Date(2026, 11, 15).toISOString(),
      to: new Date(2026, 11, 15, 23, 59, 59, 999).toISOString(),
    });
  });

  it('rejects an item it cannot show', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      items: [{ ...comment, author: { uid: 'u1', name: 'Clara' } }],
      nextCursor: null,
    }));

    await expect(listActivity({}, null)).rejects.toThrow('The activity returned an unexpected response');
  });

  it('throws the server\'s message', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'forbidden', message: 'Superadmins only' }, 403));

    const error = await listActivity({}, null).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, message: 'Superadmins only' });
  });
});

describe('readActivityFilters and activityFiltersToSearch', () => {
  it('reads the author and the day from the URL', () => {
    expect(readActivityFilters(new URLSearchParams('email=+bot%40spam.example+&day=2026-12-15')))
      .toEqual({ email: 'bot@spam.example', day: '2026-12-15' });
  });

  it('takes the uid over the email, and drops a day that is not one and a uid that is too long', () => {
    expect(readActivityFilters(new URLSearchParams('uid=u1&email=a%40b.c&day=yesterday'))).toEqual({ uid: 'u1' });
    expect(readActivityFilters(new URLSearchParams(`uid=${'u'.repeat(129)}`))).toEqual({});
  });

  it('writes the filters in a fixed order', () => {
    expect(activityFiltersToSearch({ day: '2026-12-15', email: 'a@b.c' }).toString())
      .toBe('email=a%40b.c&day=2026-12-15');
    expect(activityFiltersToSearch({}).toString()).toBe('');
  });
});

describe('blockUser and unblockUser', () => {
  it('blocks with POST and reads what was deleted', async () => {
    const result = { uid: 'u/1', deletedComments: 3, deletedAscents: 1, accountDisabled: true };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(result));

    await expect(blockUser('u/1')).resolves.toEqual(result);

    const { url, init } = lastRequest();
    expect(url).toBe('/api/users/u%2F1/block');
    expect(init?.method).toBe('POST');
  });

  it('unblocks with DELETE', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(unblockUser('u1')).resolves.toBeUndefined();

    const { url, init } = lastRequest();
    expect(url).toBe('/api/users/u1/block');
    expect(init?.method).toBe('DELETE');
  });

  it('throws when unblocking fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'accounts_failed', message: 'Could not enable the account' }, 502));

    await expect(unblockUser('u1')).rejects.toThrow('Could not enable the account');
  });
});
