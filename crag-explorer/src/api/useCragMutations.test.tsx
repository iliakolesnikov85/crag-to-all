import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_CRAG_ID, sampleCragData } from '../test/fixtures/cragData';
import { CRAG_DATA_PROTOCOL, type CragData, type DescriptionSection, type Route, type Sector } from '../types';
import type { EditableSector } from '../utils/editors/editAccess';
import { ApiError } from './apiError';
import { createSector, deleteSector, getCrag, patchCrag, patchSector } from './client';
import { APP_VERSION_ERROR_NAME } from './errorReporter';
import { createAppQueryClient, queryKeys } from './queryClient';
import { EditConflictError } from './saveWithRebase';
import {
  useCreateSector,
  useDeleteSector,
  usePatchCrag,
  usePatchSector,
} from './useCragMutations';

vi.mock('./client', () => ({
  patchCrag: vi.fn(),
  patchSector: vi.fn(),
  createSector: vi.fn(),
  deleteSector: vi.fn(),
  getCrag: vi.fn(),
}));

const nextDescription: DescriptionSection[] = [
  { subheader: 'Access', paragraphs: ['New approach'] },
];

const mainSector: EditableSector = {
  ...sampleCragData.sectors[0],
  id: 'sector-1',
  version: 1,
};

const otherSector: Sector = {
  ...sampleCragData.sectors[1],
  id: 'sector-2',
  version: 1,
};

const loadedCrag: CragData = {
  ...sampleCragData,
  version: 3,
  description: [{ subheader: 'Access', paragraphs: ['Old approach'] }],
  sectors: [mainSector, otherSector],
};

function cragDocument(version: number, description: DescriptionSection[]): CragData {
  return { ...sampleCragData, version, description };
}

function renderMutation<T>(client: QueryClient, useHook: () => T) {
  return renderHook(useHook, {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
}

function renderCragMutation(client: QueryClient) {
  return renderMutation(client, () => usePatchCrag(SAMPLE_CRAG_ID));
}

function startStaleCragFetch(client: QueryClient, stale: CragData): () => void {
  let finish = (): void => { };
  const pending = new Promise<CragData>((resolve) => {
    finish = () => resolve(stale);
  });
  const request = client.fetchQuery({
    queryKey: queryKeys.crag(SAMPLE_CRAG_ID),
    queryFn: () => pending,
  });
  void request.catch((error: unknown) => {
    console.warn('In-flight crag fetch ended:', error);
  });
  return finish;
}

async function settleStaleFetch(finish: () => void): Promise<void> {
  await act(async () => {
    finish();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

function expectSavedDescription(client: QueryClient): void {
  expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))).toMatchObject({
    version: 4,
    description: nextDescription,
  });
}

describe('usePatchCrag', () => {
  beforeEach(() => {
    vi.mocked(patchCrag).mockReset();
  });

  it('keeps the save when an earlier crag fetch resolves afterwards', async () => {
    const stale = cragDocument(3, [{ subheader: 'Access', paragraphs: ['Old approach'] }]);
    vi.mocked(patchCrag).mockResolvedValue({
      description: nextDescription,
      version: 4,
    });
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), stale);
    const finishStaleFetch = startStaleCragFetch(client, stale);
    expect(client.isFetching({ queryKey: queryKeys.crag(SAMPLE_CRAG_ID) })).toBe(1);

    const { result } = renderCragMutation(client);
    await result.current.mutateAsync({ base: { version: 3 }, patch: { description: nextDescription } });
    await settleStaleFetch(finishStaleFetch);

    expectSavedDescription(client);
  });

  it('keeps the save when a crag fetch starts while the save is in flight', async () => {
    const stale = cragDocument(3, [{ subheader: 'Access', paragraphs: ['Old approach'] }]);
    let resolvePatch: (saved: { description: DescriptionSection[]; version: number }) => void = () => { };
    vi.mocked(patchCrag).mockImplementation(
      () => new Promise((resolve) => {
        resolvePatch = resolve;
      }),
    );
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), stale);
    const { result } = renderCragMutation(client);

    const saving = result.current.mutateAsync({ base: { version: 3 }, patch: { description: nextDescription } });
    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalled();
    });
    const finishStaleFetch = startStaleCragFetch(client, stale);
    resolvePatch({ description: nextDescription, version: 4 });
    await saving;
    await settleStaleFetch(finishStaleFetch);

    expectSavedDescription(client);
  });
});

describe('crag cache updates', () => {
  beforeEach(() => {
    vi.mocked(patchCrag).mockReset();
    vi.mocked(patchSector).mockReset();
    vi.mocked(createSector).mockReset();
    vi.mocked(deleteSector).mockReset();
  });

  it('replaces the description and version and keeps the sectors', async () => {
    vi.mocked(patchCrag).mockResolvedValue({
      description: nextDescription,
      version: 4,
    });
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), loadedCrag);

    const { result } = renderCragMutation(client);
    await result.current.mutateAsync({ base: { version: 3 }, patch: { description: nextDescription } });

    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))).toEqual({
      ...loadedCrag,
      description: nextDescription,
      version: 4,
    });
  });

  it('replaces the markers and version and keeps the sectors', async () => {
    const markers = [{ type: 'wc' as const, info: 'By the barn', geo: { lat: 1, lon: 2 } }];
    vi.mocked(patchCrag).mockResolvedValue({ markers, version: 4 });
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), loadedCrag);

    const { result } = renderCragMutation(client);
    await result.current.mutateAsync({ base: { version: 3 }, patch: { markers } });

    expect(patchCrag).toHaveBeenCalledWith(SAMPLE_CRAG_ID, 3, { markers });
    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))).toEqual({
      ...loadedCrag,
      markers,
      version: 4,
    });
  });

  it('replaces the saved sector and leaves the rest of the crag', async () => {
    const moved: Sector = {
      ...mainSector,
      name: 'North Wall',
      version: 2,
      geo: { lat: 1, lon: 2 },
    };
    vi.mocked(patchSector).mockResolvedValue(moved);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), loadedCrag);

    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));
    await result.current.mutateAsync({
      base: mainSector,
      patch: { name: 'North Wall', geo: { lat: 1, lon: 2 } },
    });

    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))).toEqual({
      ...loadedCrag,
      sectors: [moved, otherSector],
    });
  });

  it('keeps the ascent counts on screen, which a saved sector comes back without', async () => {
    const [classic, mystery] = mainSector.routes;
    const counted: CragData = {
      ...loadedCrag,
      sectors: [
        { ...mainSector, routes: [{ ...classic, ascentCount: 4 }, { ...mystery, ascentCount: 1 }] },
        otherSector,
      ],
    };
    const saved: Sector = { ...mainSector, version: 2, routes: [{ ...classic, grade: '7a' }, mystery] };
    vi.mocked(patchSector).mockResolvedValue(saved);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), counted);

    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));
    await result.current.mutateAsync({ base: mainSector, patch: { routes: saved.routes } });

    const routes = client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))?.sectors[0].routes;
    expect(routes?.map((route) => [route.grade, route.ascentCount])).toEqual([['7a', 4], [mystery.grade, 1]]);
  });

  it('gives 0 ascents to a route added to a sector that had none, when the crag has counts', async () => {
    const [classic, mystery] = mainSector.routes;
    const empty: EditableSector = { ...mainSector, routes: [] };
    const counted: CragData = {
      ...loadedCrag,
      sectors: [empty, { ...otherSector, routes: [{ ...mystery, ascentCount: 2 }] }],
    };
    const saved: Sector = { ...empty, version: 2, routes: [classic] };
    vi.mocked(patchSector).mockResolvedValue(saved);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), counted);

    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));
    await result.current.mutateAsync({ base: empty, patch: { routes: saved.routes } });

    const routes = client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))?.sectors[0].routes;
    expect(routes?.map((route) => route.ascentCount)).toEqual([0]);
  });

  it('appends a created sector', async () => {
    const created: Sector = {
      id: 'north',
      name: 'North Wall',
      version: 1,
      geo: { lat: 1, lon: 2 },
      routes: [],
      images: [],
    };
    vi.mocked(createSector).mockResolvedValue(created);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), loadedCrag);

    const { result } = renderMutation(client, () => useCreateSector(SAMPLE_CRAG_ID));
    await result.current.mutateAsync({ name: 'North Wall', geo: { lat: 1, lon: 2 } });

    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))).toEqual({
      ...loadedCrag,
      sectors: [mainSector, otherSector, created],
    });
  });

  it('removes the deleted sector and leaves the others', async () => {
    vi.mocked(deleteSector).mockResolvedValue(undefined);
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), loadedCrag);

    const { result } = renderMutation(client, () => useDeleteSector(SAMPLE_CRAG_ID));
    await result.current.mutateAsync({ sectorId: 'sector-1', version: 1 });

    expect(deleteSector).toHaveBeenCalledWith(SAMPLE_CRAG_ID, 'sector-1', 1);

    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))).toEqual({
      ...loadedCrag,
      sectors: [otherSector],
    });
  });

  it('updates the crag that was saved and leaves a different crag cached', async () => {
    vi.mocked(patchCrag).mockResolvedValue({
      description: nextDescription,
      version: 4,
    });
    const client = createAppQueryClient();
    const otherCrag = { ...loadedCrag, name: 'Other' };
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), loadedCrag);
    client.setQueryData(queryKeys.crag('other'), otherCrag);

    const { result } = renderMutation(client, () => usePatchCrag('other'));
    await result.current.mutateAsync({ base: { version: 3 }, patch: { description: nextDescription } });

    expect(client.getQueryData(queryKeys.crag(SAMPLE_CRAG_ID))).toEqual(loadedCrag);
    expect(client.getQueryData<CragData>(queryKeys.crag('other'))).toEqual({
      ...otherCrag,
      description: nextDescription,
      version: 4,
    });
  });
});

describe('saves after someone else saved', () => {
  const classic: Route = {
    id: 'route-classic',
    name: 'Classic',
    grade: '6a',
    sectorName: 'Main Wall',
    description: '',
    tags: [],
    images: [],
  };
  const arete: Route = { ...classic, id: 'route-arete', name: 'Arete', grade: '7a' };
  const base: EditableSector = { ...mainSector, routes: [classic, arete] };

  function versionConflict(): ApiError {
    return new ApiError('This sector was updated somewhere else.', 409, 'request-1', 'version_conflict');
  }

  function latestCrag(sector: Sector): CragData {
    return { ...loadedCrag, sectors: [sector, otherSector] };
  }

  beforeEach(() => {
    vi.mocked(patchSector).mockReset();
    vi.mocked(deleteSector).mockReset();
    vi.mocked(getCrag).mockReset();
  });

  it('merges an edit of another route and sends the save again', async () => {
    const latest: Sector = { ...base, version: 2, routes: [classic, { ...arete, grade: '7a+' }] };
    const saved: Sector = { ...latest, version: 3, routes: [{ ...classic, grade: '6b' }, latest.routes[1]!] };
    vi.mocked(patchSector).mockRejectedValueOnce(versionConflict()).mockResolvedValueOnce(saved);
    vi.mocked(getCrag).mockResolvedValue(latestCrag(latest));
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), latestCrag(base));

    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));
    await result.current.mutateAsync({ base, patch: { routes: [{ ...classic, grade: '6b' }, arete] } });

    expect(getCrag).toHaveBeenCalledWith(SAMPLE_CRAG_ID, { cache: 'no-store' });
    expect(patchSector).toHaveBeenLastCalledWith(SAMPLE_CRAG_ID, 'sector-1', 2, {
      routes: [{ ...classic, grade: '6b' }, { ...arete, grade: '7a+' }],
    });
    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))?.sectors[0]).toEqual(saved);
  });

  it('reports an edit of the same route field, shows theirs, and puts mine over it when asked', async () => {
    const latest: Sector = { ...base, version: 2, routes: [{ ...classic, grade: '6a+' }, arete] };
    const mine = { routes: [{ ...classic, grade: '6b' }, arete] };
    vi.mocked(patchSector)
      .mockRejectedValueOnce(versionConflict())
      .mockRejectedValueOnce(versionConflict())
      .mockResolvedValueOnce({ ...latest, version: 3, routes: mine.routes });
    vi.mocked(getCrag).mockResolvedValue(latestCrag(latest));
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), latestCrag(base));
    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));

    const conflict = await result.current.mutateAsync({ base, patch: mine, overwrite: false })
      .catch((error: unknown) => error);

    expect(conflict).toBeInstanceOf(EditConflictError);
    expect((conflict as Error).message).toBe(
      'Someone else changed the route "Classic" (grade) while you were editing. '
      + 'The page now shows their version. Save again to put your change over it.',
    );
    expect(patchSector).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))?.sectors[0]).toEqual(latest);

    await result.current.mutateAsync({ base, patch: mine, overwrite: true });

    expect(patchSector).toHaveBeenLastCalledWith(SAMPLE_CRAG_ID, 'sector-1', 2, mine);
  });

  it('does not tell to save again when the action cannot put a change over theirs', async () => {
    const latest: Sector = { ...base, version: 2, routes: [{ ...classic, grade: '6a+' }, arete] };
    vi.mocked(patchSector).mockRejectedValueOnce(versionConflict());
    vi.mocked(getCrag).mockResolvedValue(latestCrag(latest));
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), latestCrag(base));
    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));

    const conflict = await result.current.mutateAsync({ base, patch: { routes: [arete] } })
      .catch((error: unknown) => error);

    expect((conflict as Error).message).toBe(
      'Someone else changed the route "Classic" while you were editing. The page now shows their version.',
    );
  });

  it.each([
    ['the network drops', () => vi.mocked(getCrag).mockRejectedValue(new TypeError('Failed to fetch')), 'TypeError'],
    [
      'the crag is gone',
      () => vi.mocked(getCrag).mockRejectedValue(new ApiError('Failed to fetch crag data (404)', 404)),
      null,
    ],
  ])('says the save was not made when the reload after a conflict fails because %s', async (_case, arrange, causeName) => {
    vi.mocked(patchSector).mockRejectedValueOnce(versionConflict());
    arrange();
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), latestCrag(base));
    const { result } = renderMutation(client, () => usePatchSector(SAMPLE_CRAG_ID));

    const failure = await result.current.mutateAsync({ base, patch: { name: 'North Wall' } })
      .catch((error: unknown) => error);

    expect((failure as Error).message).toBe(causeName
      ? 'Someone else saved a change first, and it could not be loaded, so your change was not saved. '
        + 'Reload the page and try again.'
      : 'Someone else deleted this sector, so your change was not saved.');
    expect((failure as { cause?: Error }).cause?.name).toBe(causeName ?? undefined);
  });

  it('shows the changed sector when a delete meets a newer version', async () => {
    const latest: Sector = { ...base, version: 2, name: 'North Wall' };
    vi.mocked(deleteSector).mockRejectedValue(versionConflict());
    vi.mocked(getCrag).mockResolvedValue(latestCrag(latest));
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), latestCrag(base));
    const { result } = renderMutation(client, () => useDeleteSector(SAMPLE_CRAG_ID));

    await expect(result.current.mutateAsync({ sectorId: 'sector-1', version: 1 })).rejects.toBeInstanceOf(ApiError);

    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))?.sectors[0]).toEqual(latest);
  });

  it.each([
    ['the network drops', () => vi.mocked(getCrag).mockRejectedValue(new TypeError('Failed to fetch')), 'TypeError'],
    [
      'a newer app saved the crag',
      () => vi.mocked(getCrag).mockResolvedValue({ ...latestCrag(base), protocolVersion: CRAG_DATA_PROTOCOL + 1 }),
      APP_VERSION_ERROR_NAME,
    ],
  ])('asks for a reload when a delete conflict cannot show the changes because %s', async (_case, arrange, causeName) => {
    vi.mocked(deleteSector).mockRejectedValue(versionConflict());
    arrange();
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.crag(SAMPLE_CRAG_ID), latestCrag(base));
    const { result } = renderMutation(client, () => useDeleteSector(SAMPLE_CRAG_ID));

    const failure = await result.current.mutateAsync({ sectorId: 'sector-1', version: 1 }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      'Someone else changed this sector. Reload the page to see their changes, then delete it again.',
    );
    expect((failure as { cause?: Error }).cause?.name).toBe(causeName);
    expect(client.getQueryData<CragData>(queryKeys.crag(SAMPLE_CRAG_ID))?.sectors[0]).toEqual(base);
  });
});
