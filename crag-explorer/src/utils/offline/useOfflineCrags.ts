import { useCallback, useEffect, useState } from 'react';
import { useOnlineStatus } from '../browser/useOnlineStatus';
import { isOfflineDataOutdated, pruneUnlistedPack } from './offlineCrag';
import { getAllOfflineManifests } from './offlineManifestDb';

/** Not awaited: a removal fires `offline-crags-changed`, which refreshes the list. */
function pruneInBackground(cragId: string): void {
  pruneUnlistedPack(cragId).catch((error: unknown) => {
    console.warn(`Could not remove the offline pack of crag "${cragId}":`, error);
  });
}

/**
 * Saved packs and, online, which of them need an update. `listedIds` are the
 * crags in the crag list. Online, that list is the server's, so a saved crag
 * missing from it was deleted or is hidden from this user. Its pack gets no
 * update check, which would only answer 404, and `pruneUnlistedPack` removes
 * it once it is old.
 */
export function useOfflineCrags(listedIds: ReadonlySet<string>): {
  downloadedIds: Set<string>;
  /** Map cragId → needs update (online only, downloaded crags in the list). */
  updateStatusMap: Map<string, boolean>;
} {
  const online = useOnlineStatus();
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [updateStatusMap, setUpdateStatusMap] = useState<Map<string, boolean>>(
    new Map(),
  );

  const refresh = useCallback(() => {
    getAllOfflineManifests().then(async (manifests) => {
      const ids = manifests.map((m) => m.cragId);
      setDownloadedIds(new Set(ids));

      if (!online || ids.length === 0) {
        setUpdateStatusMap(new Map());
        return;
      }

      ids.filter((id) => !listedIds.has(id)).forEach(pruneInBackground);
      const entries = await Promise.all(
        ids
          .filter((id) => listedIds.has(id))
          .map(async (id) => {
            const outdated = await isOfflineDataOutdated(id);
            return [id, outdated] as const;
          }),
      );
      setUpdateStatusMap(new Map(entries));
    });
  }, [online, listedIds]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    window.addEventListener('offline-crags-changed', refresh);
    return () => window.removeEventListener('offline-crags-changed', refresh);
  }, [refresh]);

  return { downloadedIds, updateStatusMap };
}
