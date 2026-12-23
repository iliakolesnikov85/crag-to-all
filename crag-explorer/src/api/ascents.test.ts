import type { AscentView } from '@crag-to-all/shared-crag';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, requestUrl } from '../test/helpers';
import { createAscent, deleteAscent, listMyAscents, updateAscent } from './ascents';
import { getAccessToken } from './auth';

vi.mock('./auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => 'token-1'),
}));

const ascent: AscentView = {
  id: '0123456789abcdef01234567',
  date: '2026-11-28',
  type: 'redpoint',
  gradeOpinion: '6B+',
  createdAt: '2026-11-28T18:00:00.000Z',
  updatedAt: '2026-11-28T18:00:00.000Z',
  route: {
    id: 'r1',
    name: 'Ocelot',
    grade: '6B+',
    type: 'Boulder',
    sectorId: 's1',
    sectorName: 'Main Wall',
    cragId: 'shulaveri',
    cragName: 'Shulaveri',
  },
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

describe('listMyAscents', () => {
  it('reads the logbook with the signed-in token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ ascents: [ascent] }));

    await expect(listMyAscents()).resolves.toEqual([ascent]);

    const { url, init } = lastRequest();
    expect(url).toBe('/api/me/ascents');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('keeps an ascent whose route is gone', async () => {
    const gone = { ...ascent, route: { ...ascent.route, id: null, sectorId: null } };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ ascents: [gone] }));

    await expect(listMyAscents()).resolves.toEqual([gone]);
  });

  it('throws on a body of another shape', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [] }));
    await expect(listMyAscents()).rejects.toThrow('unexpected response');

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ ascents: [{ ...ascent, type: 'toprope' }] }));
    await expect(listMyAscents()).rejects.toThrow('unexpected response');

    const badThumb = { ...ascent, route: { ...ascent.route, topoImageFile: 42 } };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ ascents: [badThumb] }));
    await expect(listMyAscents()).rejects.toThrow('unexpected response');
  });

  it('keeps the route\'s topo for a thumbnail', async () => {
    const withTopo = { ...ascent, route: { ...ascent.route, topoImageFile: 'wall.webp' } };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ ascents: [withTopo] }));

    await expect(listMyAscents()).resolves.toEqual([withTopo]);
  });

  it('throws the API message for an error status', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'unauthorized', message: 'Sign in' }, 401));

    await expect(listMyAscents()).rejects.toMatchObject({ message: 'Sign in', status: 401 });
  });
});

describe('ascent writes', () => {
  it('logs an ascent of a route', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(ascent, 201));

    await expect(createAscent('route/1', { date: '2026-11-28', type: 'flash' })).resolves.toEqual(ascent);

    const { url, init } = lastRequest();
    expect(url).toBe('/api/routes/route%2F1/ascents');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ date: '2026-11-28', type: 'flash' });
  });

  it('replaces an ascent', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(ascent));

    await updateAscent(ascent.id, { date: '2026-11-28', type: 'redpoint', tries: 3 });

    const { url, init } = lastRequest();
    expect(url).toBe(`/api/ascents/${ascent.id}`);
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ date: '2026-11-28', type: 'redpoint', tries: 3 });
  });

  it('deletes an ascent', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(deleteAscent(ascent.id)).resolves.toBeUndefined();

    const { url, init } = lastRequest();
    expect(url).toBe(`/api/ascents/${ascent.id}`);
    expect(init?.method).toBe('DELETE');
  });

  it('throws the API message when a save is refused', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ error: 'bad_request', message: 'type: onsight is not possible on a Boulder route' }, 400),
    );

    await expect(createAscent('r1', { date: '2026-11-28', type: 'onsight' })).rejects.toMatchObject({
      message: 'type: onsight is not possible on a Boulder route',
      status: 400,
    });
  });
});
