import type { AscentView, AscentWrite } from '@crag-to-all/shared-crag';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { getAuthAccount } from '../auth/session';
import { useAuthReady, useAuthSession } from '../auth/useAuthSession';
import { withAscent, withoutAscent } from '../utils/ascents/ascentList';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import { createAscent, deleteAscent, listMyAscents, updateAscent } from './ascents';
import { queryKeys } from './queryClient';

/**
 * Saves here update the list in place, so it goes stale only through another
 * device. Each page with checkmarks would otherwise load the whole logbook again.
 */
const MY_ASCENTS_STALE_MS = 60 * 60_000;

/** Stable, so the query does not run `select` again on every render. */
const ALL_ASCENTS = (ascents: AscentView[]): AscentView[] => ascents;

interface CreateAscentInput {
  routeId: string;
  write: AscentWrite;
}

interface UpdateAscentInput {
  ascentId: string;
  write: AscentWrite;
}

/** The signed-in user's logbook, loaded once for every route on screen. */
function useMyAscentsQuery<T>(select: (ascents: AscentView[]) => T) {
  const authReady = useAuthReady();
  const uid = useAuthSession()?.uid ?? null;
  const online = useOnlineStatus();
  return useQuery({
    queryKey: queryKeys.myAscents(uid ?? ''),
    queryFn: ({ signal }) => listMyAscents({ signal }),
    enabled: authReady && uid !== null && online,
    staleTime: MY_ASCENTS_STALE_MS,
    select,
  });
}

/**
 * Puts a saved change into the cached logbook. A list request still in flight
 * started before the save, so it is cancelled first. With no list loaded, the
 * next read loads it.
 */
async function writeMyAscents(
  queryClient: QueryClient,
  write: (list: readonly AscentView[]) => AscentView[],
): Promise<void> {
  const uid = getAuthAccount()?.uid;
  if (!uid) return;
  const queryKey = queryKeys.myAscents(uid);
  await queryClient.cancelQueries({ queryKey, exact: true });
  const current = queryClient.getQueryData<AscentView[]>(queryKey);
  if (current) {
    queryClient.setQueryData(queryKey, write(current));
    return;
  }
  await queryClient.invalidateQueries({ queryKey, exact: true });
}

/** The signed-in user's whole logbook, newest day first. Disabled signed out and offline. */
export function useMyAscents() {
  return useMyAscentsQuery(ALL_ASCENTS);
}

/** The signed-in user's ascents of one route, newest first. */
export function useRouteAscents(routeId: string) {
  const select = useCallback(
    (ascents: AscentView[]) => ascents.filter((ascent) => ascent.route.id === routeId),
    [routeId],
  );
  return useMyAscentsQuery(select);
}

export function useCreateAscent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['ascent-create'],
    mutationFn: ({ routeId, write }: CreateAscentInput) => createAscent(routeId, write),
    onSuccess: (ascent) => writeMyAscents(queryClient, (list) => withAscent(list, ascent)),
  });
}

export function useUpdateAscent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['ascent-update'],
    mutationFn: ({ ascentId, write }: UpdateAscentInput) => updateAscent(ascentId, write),
    onSuccess: (ascent) => writeMyAscents(queryClient, (list) => withAscent(list, ascent)),
  });
}

export function useDeleteAscent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['ascent-delete'],
    mutationFn: (ascentId: string) => deleteAscent(ascentId),
    onSuccess: (_result, ascentId) => writeMyAscents(queryClient, (list) => withoutAscent(list, ascentId)),
  });
}
