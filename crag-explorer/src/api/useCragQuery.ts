import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useAuthSession } from '../auth/useAuthSession';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import type { CragData } from '../types';
import { isCragOffline, loadCragDataJson, type LoadedCragData } from '../utils/offline';
import { networkRetryDelay } from './networkRetry';
import { queryKeys } from './queryClient';

const OFFLINE_CRAG_MESSAGE =
  'You are offline. Download this crag from the Download tab while you have internet.';

/** The crag whose last load fell back to the saved copy, and how many loads in a row did. */
interface SavedCopyLoads {
  key: string;
  count: number;
}

async function queryCragData(cragId: string, online: boolean): Promise<LoadedCragData> {
  try {
    return await loadCragDataJson(cragId);
  } catch (error) {
    // Without a saved pack, offline is the whole story. With one, the load
    // error says what is wrong with the pack.
    if (!online && !(await isCragOffline(cragId))) {
      console.warn(
        `Crag "${cragId}" failed to load while offline:`,
        error,
      );
      // The cause lets the error reporter skip a plain network failure.
      throw Object.assign(new Error(OFFLINE_CRAG_MESSAGE), { cause: error });
    }
    if (error instanceof Error) throw error;
    throw new Error('Failed to load crag data');
  }
}

export interface CragQuery {
  query: UseQueryResult<CragData>;
  /** The page shows the copy saved on this device, because the server could not be reached. */
  fromSavedCopy: boolean;
}

export function useCragQuery(cragId: string | null): CragQuery {
  const online = useOnlineStatus();
  const account = useAuthSession();
  const uid = account?.uid ?? null;
  const onlineRef = useRef(online);
  const queryClient = useQueryClient();
  // Kept beside the query, not in it: edits write plain CragData to the cache.
  const [savedCopyLoads, setSavedCopyLoads] = useState<SavedCopyLoads | null>(null);
  const loadKey = JSON.stringify([cragId, uid]);
  const savedCopyCount = savedCopyLoads?.key === loadKey ? savedCopyLoads.count : 0;
  // Online with a saved copy on screen: ask the server again now and then, and
  // when the app returns to the foreground. In offline mode the crag list does
  // this instead, and the effect below reloads the crag when it succeeds.
  const retrying = savedCopyCount > 0 && online;

  const query = useQuery({
    queryKey: queryKeys.crag(cragId ?? '', uid),
    enabled: Boolean(cragId),
    queryFn: async ({ signal }) => {
      if (!cragId) throw new Error('Failed to load crag data');
      const loaded = await queryCragData(cragId, onlineRef.current);
      // A cancelled load (an edit cancels one) never reaches the cache.
      if (!signal.aborted) {
        setSavedCopyLoads((previous) => (
          loaded.fromSavedCopy
            ? { key: loadKey, count: previous?.key === loadKey ? previous.count + 1 : 1 }
            : null
        ));
      }
      return loaded.data;
    },
    refetchInterval: retrying ? networkRetryDelay(savedCopyCount) : false,
    refetchOnWindowFocus: retrying,
  });

  useEffect(() => {
    if (onlineRef.current === online) return;
    onlineRef.current = online;
    if (!cragId) return;
    void queryClient.invalidateQueries({ queryKey: queryKeys.crag(cragId, uid) });
  }, [online, cragId, queryClient, uid]);

  return { query, fromSavedCopy: savedCopyCount > 0 };
}
