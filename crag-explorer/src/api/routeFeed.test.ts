import type { RouteCommentView, RouteFeedAscent, RouteFeedComment } from '@crag-to-all/shared-crag';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, requestUrl } from '../test/helpers';
import { getAccessToken } from './auth';
import { createRouteComment, deleteRouteComment, getRouteFeed, updateRouteComment } from './routeFeed';

vi.mock('./auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => 'token-1'),
}));

const comment: RouteFeedComment = {
  kind: 'comment',
  id: '0123456789abcdef01234567',
  routeId: 'r1',
  comment: 'Loose block on the right',
  createdAt: '2026-12-15T09:00:00.000Z',
  updatedAt: '2026-12-15T09:00:00.000Z',
  author: { uid: 'u1', name: 'Clara' },
};

const ascent: RouteFeedAscent = {
  kind: 'ascent',
  id: '0123456789abcdef01234568',
  date: '2026-12-14',
  type: 'redpoint',
  tries: 3,
  gradeOpinion: '6b',
  createdAt: '2026-12-14T18:00:00.000Z',
  updatedAt: '2026-12-14T18:00:00.000Z',
  author: { uid: 'u2', name: null },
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

describe('getRouteFeed', () => {
  it('reads a page of the filter, from a cursor', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [comment, ascent], nextCursor: 'next' }));

    await expect(getRouteFeed('route/1', 'all', 'abc_1')).resolves.toEqual({
      items: [comment, ascent],
      nextCursor: 'next',
    });

    const url = new URL(lastRequest().url, 'http://test');
    expect(url.pathname).toBe('/api/routes/route%2F1/feed');
    expect(Object.fromEntries(url.searchParams)).toEqual({ filter: 'all', limit: '20', cursor: 'abc_1' });
  });

  it('asks for the first page without a cursor, signed out too', async () => {
    vi.mocked(getAccessToken).mockResolvedValue(null);
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null }));

    await expect(getRouteFeed('r1', 'comments', null)).resolves.toEqual({ items: [], nextCursor: null });

    const { url, init } = lastRequest();
    expect(new URL(url, 'http://test').searchParams.has('cursor')).toBe(false);
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });

  it('throws on a body of another shape', async () => {
    const bodies = [
      { comments: [] },
      { items: [], nextCursor: 3 },
      { items: [{ ...comment, kind: 'like' }], nextCursor: null },
      { items: [{ ...ascent, type: 'toprope' }], nextCursor: null },
      { items: [{ ...comment, author: { uid: 'u1' } }], nextCursor: null },
      { items: [{ ...comment, comment: undefined }], nextCursor: null },
    ];
    for (const body of bodies) {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(body));
      await expect(getRouteFeed('r1', 'all', null)).rejects.toThrow('unexpected response');
    }
  });

  it('throws the API message for an error status', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'not_found', message: 'route not found' }, 404));

    await expect(getRouteFeed('r1', 'comments', null)).rejects.toMatchObject({ message: 'route not found', status: 404 });
  });
});

describe('route comment writes', () => {
  const { kind: _kind, ...view } = comment;
  const saved: RouteCommentView = view;

  it('posts a comment on a route', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(saved, 201));

    await expect(createRouteComment('r1', 'Hello')).resolves.toEqual(saved);

    const { url, init } = lastRequest();
    expect(url).toBe('/api/routes/r1/comments');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-1');
    expect(JSON.parse(String(init?.body))).toEqual({ comment: 'Hello' });
  });

  it('edits and deletes a comment', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(saved));
    await updateRouteComment(saved.id, 'Edited');
    expect(lastRequest().url).toBe(`/api/comments/${saved.id}`);
    expect(lastRequest().init?.method).toBe('PUT');
    expect(JSON.parse(String(lastRequest().init?.body))).toEqual({ comment: 'Edited' });

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(deleteRouteComment(saved.id)).resolves.toBeUndefined();
    expect(lastRequest().init?.method).toBe('DELETE');
  });

  it('throws the API message when a write is refused', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'forbidden', message: 'Forbidden' }, 403));

    await expect(updateRouteComment(saved.id, 'x')).rejects.toMatchObject({ message: 'Forbidden', status: 403 });
  });
});
