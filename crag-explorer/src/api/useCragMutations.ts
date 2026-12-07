import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { getAuthAccount } from '../auth/session';
import type { CragData, Sector } from '../types';
import {
  createSector,
  deleteSector,
  patchCrag,
  patchSector,
  type CragContentPatch,
  type CragContentPatchResult,
  type CreateSectorInput,
  type SectorPatch,
} from './client';
import { queryKeys } from './queryClient';

// A crag refetch that started before this write can resolve later and replace the
// cache with the older document. Cancel that fetch before applying the response.
// Cancellation reverts it to the pre-fetch snapshot; the write then runs on top.
function cragQueryKey(cragId: string) {
  return queryKeys.crag(cragId, getAuthAccount()?.uid ?? null);
}

function cancelInFlightCragFetch(queryClient: QueryClient, cragId: string): Promise<void> {
  return queryClient.cancelQueries({ queryKey: cragQueryKey(cragId), exact: true });
}

function writeCragData(
  queryClient: QueryClient,
  cragId: string,
  write: (current: CragData) => CragData,
): void {
  void cancelInFlightCragFetch(queryClient, cragId);
  queryClient.setQueryData<CragData>(cragQueryKey(cragId), (current) =>
    current ? write(current) : current,
  );
}

function applyCragPatch(
  queryClient: QueryClient,
  cragId: string,
  saved: CragContentPatchResult,
): void {
  writeCragData(queryClient, cragId, (current) => ({
    ...current,
    ...(saved.description !== undefined ? { description: saved.description } : {}),
    ...(saved.markers !== undefined ? { markers: saved.markers } : {}),
    ...(saved.images !== undefined ? { images: saved.images } : {}),
    version: saved.version,
  }));
}

function replaceSector(queryClient: QueryClient, cragId: string, sector: Sector): void {
  writeCragData(queryClient, cragId, (current) => {
    if (sector.id == null) return current;
    return {
      ...current,
      sectors: current.sectors.map((item) => (item.id === sector.id ? sector : item)),
    };
  });
}

function appendSector(queryClient: QueryClient, cragId: string, sector: Sector): void {
  writeCragData(queryClient, cragId, (current) => ({
    ...current,
    sectors: [...current.sectors, sector],
  }));
}

function removeSector(queryClient: QueryClient, cragId: string, sectorId: string): void {
  writeCragData(queryClient, cragId, (current) => ({
    ...current,
    sectors: current.sectors.filter((sector) => sector.id !== sectorId),
  }));
}

export function usePatchCrag(cragId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ version, ...patch }: { version: number } & CragContentPatch) =>
      patchCrag(cragId, version, patch),
    onMutate: () => cancelInFlightCragFetch(queryClient, cragId),
    onSuccess: (saved) => {
      applyCragPatch(queryClient, cragId, saved);
      // The catalog's `titleImage` comes from the gallery, and the homepage card shows it.
      if (saved.images !== undefined) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.cragsAll });
      }
    },
  });
}

export function usePatchSector(cragId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      sectorId: string;
      version: number;
      patch: SectorPatch;
    }) => patchSector(cragId, input.sectorId, input.version, input.patch),
    onMutate: () => cancelInFlightCragFetch(queryClient, cragId),
    onSuccess: (sector) => {
      replaceSector(queryClient, cragId, sector);
    },
  });
}

export function useCreateSector(cragId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sector: CreateSectorInput) => createSector(cragId, sector),
    onMutate: () => cancelInFlightCragFetch(queryClient, cragId),
    onSuccess: (sector) => {
      appendSector(queryClient, cragId, sector);
    },
  });
}

export function useDeleteSector(cragId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sectorId: string) => deleteSector(cragId, sectorId),
    onMutate: () => cancelInFlightCragFetch(queryClient, cragId),
    onSuccess: (_result, sectorId) => {
      removeSector(queryClient, cragId, sectorId);
    },
  });
}
