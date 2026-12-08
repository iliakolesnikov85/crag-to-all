import React from 'react';
import { MdLocationOn } from 'react-icons/md';
import { getCragGpx, getCragGpxUrl } from '../../api/client';
import { useCrag } from '../../context/CragContext';
import { getOfflineCacheName } from '../../utils/offline';
import Button from '../ui/Button';

/** How long the blob URL outlives the click. FileSaver.js uses the same delay. */
const REVOKE_DELAY_MS = 40_000;

/** The GPX saved with this crag's offline pack, or null when there is none. */
async function readOfflineGpx(cragId: string): Promise<Blob | null> {
  const cacheName = getOfflineCacheName(cragId);
  // caches.open creates a missing cache. Without a pack, leave none behind.
  if (!(await caches.has(cacheName))) return null;
  const cache = await caches.open(cacheName);
  const cached = await cache.match(getCragGpxUrl(cragId));
  return cached?.ok ? cached.blob() : null;
}

async function fetchGpx(cragId: string): Promise<Blob | null> {
  try {
    return await getCragGpx(cragId);
  } catch (error) {
    console.warn(`GPX API failed for crag "${cragId}", trying offline pack:`, error);
  }

  try {
    return await readOfflineGpx(cragId);
  } catch (error) {
    console.error(`Failed to read cached GPX for crag "${cragId}":`, error);
    return null;
  }
}

const GpxDownloadButton: React.FC = () => {
  const { crag } = useCrag();
  const cragId = crag?.id || '';

  const onDownload = async () => {
    if (!cragId) return;
    try {
      const blob = await fetchGpx(cragId);
      if (!blob) {
        console.error(`GPX download failed for crag "${cragId}"`);
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `${cragId}-sectors.gpx`;
      // Some browsers ignore a click on a detached anchor.
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // The download reads the blob after click() returns. Revoking at once
      // makes iOS Safari save nothing.
      setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_DELAY_MS);
    } catch (error) {
      console.error(`GPX download failed for crag "${cragId}":`, error);
    }
  };

  return (
    <Button variant="primary" size="lg" fullWidth onClick={() => void onDownload()}>
      <MdLocationOn size={20} aria-hidden="true" />
      Download GPX
    </Button>
  );
};

export default GpxDownloadButton;
