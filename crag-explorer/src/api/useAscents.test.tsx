import type { AscentView } from '@crag-to-all/shared-crag';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signInTestUser } from '../test/authAccount';
import { SAMPLE_CRAG_ID, sampleCragData } from '../test/fixtures/cragData';
import type { CragData } from '../types';
import { createAscent, deleteAscent } from './ascents';
import { createAppQueryClient, queryKeys } from './queryClient';
import { useCreateAscent, useDeleteAscent, useDeleteRouteAscent } from './useAscents';

vi.mock('./ascents', () => ({
  listMyAscents: vi.fn(async () => []),
  createAscent: vi.fn(),
  updateAscent: vi.fn(),
  deleteAscent: vi.fn(),
}));

const UID = 'test-user';
const classic = sampleCragData.sectors[0].routes[0];

const ascent: AscentView = {
  id: 'a1',
  date: '2026-12-01',
  type: 'flash',
  gradeOpinion: classic.grade,
  createdAt: '2026-12-01T18:00:00.000Z',
  updatedAt: '2026-12-01T18:00:00.000Z',
  route: {
    id: classic.id,
    name: classic.name,
    grade: classic.grade,
    sectorId: null,
    sectorName: 'Main Wall',
    cragId: SAMPLE_CRAG_ID,
    cragName: 'Test Crag',
  },
};

function countedCrag(count: number): CragData {
  return {
    ...sampleCragData,
    sectors: sampleCragData.sectors.map((sector) => ({
      ...sector,
      routes: sector.routes.map((route) => ({ ...route, ascentCount: route.id === classic.id ? count : 0 })),
    })),
  };
}

function classicCount(client: QueryClient, uid: string | null): number | undefined {
  const data = client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID, uid));
  return data?.sectors[0].routes.find((route) => route.id === classic.id)?.ascentCount;
}

function renderMutation<T>(client: QueryClient, useHook: () => T) {
  return renderHook(useHook, {
    wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
  });
}

beforeEach(() => {
  signInTestUser();
});

afterEach(() => {
  vi.mocked(createAscent).mockReset();
  vi.mocked(deleteAscent).mockReset();
});

describe('ascent counts', () => {
  it('counts a logged ascent in every cached copy of its crag, and reloads the route\'s feed', async () => {
    vi.mocked(createAscent).mockResolvedValue(ascent);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID, UID), countedCrag(2));
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID, null), countedCrag(2));
    client.setQueryData(queryKeys.myAscents(UID), []);
    const feedKey = queryKeys.routeFeed(classic.id, 'all');
    client.setQueryData(feedKey, { pages: [], pageParams: [] });

    const { result } = renderMutation(client, () => useCreateAscent());
    await result.current.mutateAsync({ routeId: classic.id, write: { date: ascent.date, type: 'flash' } });

    expect(classicCount(client, UID)).toBe(3);
    expect(classicCount(client, null)).toBe(3);
    expect(client.getQueryState(feedKey)?.isInvalidated).toBe(true);
  });

  it('uncounts a deleted ascent that the logbook had', async () => {
    vi.mocked(deleteAscent).mockResolvedValue(undefined);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID, UID), countedCrag(2));
    client.setQueryData(queryKeys.myAscents(UID), [ascent]);

    const { result } = renderMutation(client, () => useDeleteAscent());
    await result.current.mutateAsync(ascent.id);

    expect(classicCount(client, UID)).toBe(1);
    expect(client.getQueryData(queryKeys.myAscents(UID))).toEqual([]);
  });

  it('uncounts an ascent a moderator deleted from the feed, which their logbook lacks', async () => {
    vi.mocked(deleteAscent).mockResolvedValue(undefined);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID, UID), countedCrag(2));
    client.setQueryData(queryKeys.myAscents(UID), [ascent]);
    const feedKey = queryKeys.routeFeed(classic.id, 'all');
    client.setQueryData(feedKey, { pages: [], pageParams: [] });

    const { result } = renderMutation(client, () => useDeleteRouteAscent({ id: classic.id, cragId: SAMPLE_CRAG_ID }));
    await result.current.mutateAsync('someone-elses');

    expect(deleteAscent).toHaveBeenCalledWith('someone-elses');
    expect(classicCount(client, UID)).toBe(1);
    expect(client.getQueryState(feedKey)?.isInvalidated).toBe(true);
    expect(client.getQueryData(queryKeys.myAscents(UID))).toEqual([ascent]);
  });

  it('leaves a crag without counts as it was', async () => {
    vi.mocked(createAscent).mockResolvedValue(ascent);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID, UID), sampleCragData);
    client.setQueryData(queryKeys.myAscents(UID), []);

    const { result } = renderMutation(client, () => useCreateAscent());
    await result.current.mutateAsync({ routeId: classic.id, write: { date: ascent.date, type: 'flash' } });

    expect(client.getQueryData(queryKeys.crag(SAMPLE_CRAG_ID, UID))).toBe(sampleCragData);
  });
});
