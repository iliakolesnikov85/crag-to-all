import { cragDataProtocolStatus } from '@crag-to-all/shared-crag';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { getAuthAccount } from '../auth/session';
import type { CragData, Sector } from '../types';
import { hasAscentCounts, withAscentCountsFrom } from '../utils/ascents/ascentCount';
import { hasEditIdentity, type EditableSector } from '../utils/editors/editAccess';
import { rebaseCragPatch, rebaseSectorPatch, type CragContentBase } from '../utils/editors/rebase';
import { ApiError, isVersionConflict } from './apiError';
import { APP_VERSION_ERROR_NAME } from './errorReporter';
import {
  createSector,
  deleteSector,
  getCrag,
  patchCrag,
  patchSector,
  type CragContentPatch,
  type CragContentPatchResult,
  type CreateSectorInput,
  type SectorPatch,
} from './client';
import { queryKeys } from './queryClient';
import { saveWithRebase } from './saveWithRebase';

const SECTOR_GONE_MESSAGE = 'Someone else deleted this sector, so your change was not saved.';
const CRAG_GONE_MESSAGE = 'Someone else deleted this crag, so your change was not saved.';
const SAVE_RELOAD_FAILED_MESSAGE =
  'Someone else saved a change first, and it could not be loaded, so your change was not saved. '
  + 'Reload the page and try again.';
const NEWER_CRAG_MESSAGE =
  'This crag was saved by a newer version of the app. Reload the page and try again.';
const OLDER_CRAG_MESSAGE = 'The server sent this crag in an older format, so your change was not saved.';
const DELETE_RELOAD_FAILED_MESSAGE =
  'Someone else changed this sector. Reload the page to see their changes, then delete it again.';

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

/** Checks the format of a crag just read from the server, and shows that copy. */
async function showReloadedCrag(queryClient: QueryClient, cragId: string, latest: CragData): Promise<CragData> {
  const status = cragDataProtocolStatus(latest);
  if (status === 'newer') {
    throw Object.assign(new Error(NEWER_CRAG_MESSAGE), { name: APP_VERSION_ERROR_NAME });
  }
  if (status === 'older') throw new Error(OLDER_CRAG_MESSAGE);
  await cancelInFlightCragFetch(queryClient, cragId);
  queryClient.setQueryData<CragData>(cragQueryKey(cragId), latest);
  return latest;
}

/** Reads the crag from the server, past any cache, and shows that copy. */
async function reloadCrag(queryClient: QueryClient, cragId: string): Promise<CragData> {
  return showReloadedCrag(queryClient, cragId, await getCrag(cragId, { cache: 'no-store' }));
}

/**
 * `reloadCrag` for a save that met a newer version. Null when the crag is
 * gone. A failed read says that the change was not saved, with the read's error as the cause.
 */
async function reloadForRebase(queryClient: QueryClient, cragId: string): Promise<CragData | null> {
  let latest: CragData;
  try {
    latest = await getCrag(cragId, { cache: 'no-store' });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw Object.assign(new Error(SAVE_RELOAD_FAILED_MESSAGE), { cause: error });
  }
  return showReloadedCrag(queryClient, cragId, latest);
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

/** The saved sector keeps the ascent counts on screen: the write's response has none. */
function replaceSector(queryClient: QueryClient, cragId: string, sector: Sector): void {
  writeCragData(queryClient, cragId, (current) => {
    if (sector.id == null) return current;
    const cragHasCounts = hasAscentCounts(current.sectors);
    return {
      ...current,
      sectors: current.sectors.map((item) => (
        item.id === sector.id ? withAscentCountsFrom(item, sector, cragHasCounts) : item
      )),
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

/** A crag content save. `base` is the crag the patch was made from. */
export interface CragSaveInput {
  base: CragContentBase & { version: number };
  patch: CragContentPatch;
  /** After a reported conflict: put this save's values over the other ones. See `SaveWithRebaseOptions`. */
  overwrite?: boolean;
}

/** A sector save. `base` is the sector the patch was made from. */
export interface SectorSaveInput {
  base: EditableSector;
  patch: SectorPatch;
  /** After a reported conflict: put this save's values over the other ones. See `SaveWithRebaseOptions`. */
  overwrite?: boolean;
}

export interface SectorDeleteInput {
  sectorId: string;
  /** The version on screen. The server keeps a sector that changed since. */
  version: number;
}

export function usePatchCrag(cragId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ base, patch, overwrite }: CragSaveInput) => saveWithRebase({
      base,
      patch,
      overwrite,
      send: (version, next) => patchCrag(cragId, version, next),
      fetchLatest: async () => {
        const latest = await reloadForRebase(queryClient, cragId);
        return latest && typeof latest.version === 'number' ? { ...latest, version: latest.version } : null;
      },
      rebase: rebaseCragPatch,
      goneMessage: CRAG_GONE_MESSAGE,
    }),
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
    mutationFn: ({ base, patch, overwrite }: SectorSaveInput) => saveWithRebase({
      base,
      patch,
      overwrite,
      send: (version, next) => patchSector(cragId, base.id, version, next),
      fetchLatest: async () => {
        const latest = await reloadForRebase(queryClient, cragId);
        const sector = latest?.sectors.find((item) => item.id === base.id);
        return sector && hasEditIdentity(sector) ? sector : null;
      },
      rebase: rebaseSectorPatch,
      goneMessage: SECTOR_GONE_MESSAGE,
    }),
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
    mutationFn: async ({ sectorId, version }: SectorDeleteInput) => {
      try {
        await deleteSector(cragId, sectorId, version);
      } catch (error) {
        // Show what changed, so the person decides again with it in view.
        if (isVersionConflict(error)) {
          // The conflict's message says the page shows their changes, which is untrue without the reload.
          await reloadCrag(queryClient, cragId).catch((reloadError: unknown) => {
            throw Object.assign(new Error(DELETE_RELOAD_FAILED_MESSAGE), { cause: reloadError });
          });
        }
        throw error;
      }
    },
    onMutate: () => cancelInFlightCragFetch(queryClient, cragId),
    onSuccess: (_result, { sectorId }) => {
      removeSector(queryClient, cragId, sectorId);
    },
  });
}
