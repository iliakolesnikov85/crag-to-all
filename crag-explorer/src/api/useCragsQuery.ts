import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useAuthReady, useAuthSession } from '../auth/useAuthSession';
import { useAppOnline } from '../context/AppOnlineContext';
import type { Crag } from '../types';
import { getOfflineCragIndex, putOfflineCragIndex } from '../utils/offline';
import { IndexHttpError, listCrags } from './client';
import { networkRetryDelay } from './networkRetry';
import { queryKeys } from './queryClient';

/** Saving the list for offline use is extra. Its failure must not read as a network failure. */
async function saveOfflineCragIndex(data: Crag[]): Promise<void> {
  try {
    await putOfflineCragIndex(data);
  } catch (error) {
    console.warn('Could not save the crag index for offline use:', error);
  }
}

export function useCragsQuery() {
  const authReady = useAuthReady();
  const account = useAuthSession();
  const uid = account?.uid ?? null;
  const { markNetworkLimited, markNetworkOk } = useAppOnline();
  const markNetworkLimitedRef = useRef(markNetworkLimited);
  const markNetworkOkRef = useRef(markNetworkOk);
  markNetworkLimitedRef.current = markNetworkLimited;
  markNetworkOkRef.current = markNetworkOk;
  // Failed list requests in a row. Each one puts the app in offline mode.
  const [failures, setFailures] = useState(0);
  const recovering = failures > 0;

  return useQuery({
    queryKey: queryKeys.crags(uid),
    // Unpublished crags are hidden until we know who is signed in.
    // Loading earlier builds routes from the public list and flashes a 404.
    enabled: authReady,
    queryFn: async ({ signal }) => {
      try {
        const data = await listCrags({
          cache: navigator.onLine ? 'no-store' : 'default',
          signal,
        });
        if (signal.aborted) {
          throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
        }
        await saveOfflineCragIndex(data);
        markNetworkOkRef.current();
        setFailures(0);
        return data;
      } catch (error) {
        if (signal.aborted) throw error;
        // A 4xx answers this request: show it. A 5xx or no answer means the
        // guide cannot be reached right now, so use the saved list and retry.
        // Otherwise a retry that met a server error would replace a working
        // offline list with an error page.
        if (error instanceof IndexHttpError && error.status < 500) {
          console.error('Failed to fetch crag index:', error);
          markNetworkOkRef.current();
          setFailures(0);
          throw error;
        }
        console.warn('Failed to fetch crag index, using offline fallback:', error);
        markNetworkLimitedRef.current();
        setFailures((count) => count + 1);
        const cachedIndex = await getOfflineCragIndex();
        if (cachedIndex?.length) return cachedIndex;
        throw error;
      }
    },
    // Offline mode ends with the first list request that succeeds. Send one
    // now and then, when the app returns to the foreground, and when the
    // browser reports it is back online. A short drop sets off no browser
    // event, so the timer is what ends offline mode after it.
    refetchInterval: recovering ? networkRetryDelay(failures) : false,
    refetchOnWindowFocus: recovering,
    refetchOnReconnect: recovering,
  });
}
