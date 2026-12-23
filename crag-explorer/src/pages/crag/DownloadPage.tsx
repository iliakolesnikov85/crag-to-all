import React, { useCallback, useEffect, useState } from 'react';
import { MdPictureAsPdf } from 'react-icons/md';
import './DownloadPage.scss';
import { confirm } from '../../context/ConfirmContext';
import { useCrag } from '../../context/CragContext';
import Button from '../../components/ui/Button';
import GpxDownloadButton from '../../components/offline/GpxDownloadButton';
import OfflineInstructions from '../../components/offline/OfflineInstructions';
import { getCragGuideUrl } from '../../utils/storage/firebaseStorage';
import { CragData } from '../../types';
import { useOnlineStatus } from '../../utils/browser/useOnlineStatus';
import { useOfflineUpdateStatus } from '../../utils/offline/useOfflineUpdateStatus';
import {
  estimateCragOfflineSize,
  estimateStorage,
  getOfflineManifest,
  isCragOffline,
  type OfflineCragManifest,
  type OfflineMapTiles,
  type OfflineProgress,
  removeCragOffline,
  syncCragOffline,
} from '../../utils/offline';
import { formatBytes } from '../../utils/common/formatBytes';
import { formatDateTime } from '../../utils/common/formatDate';

const STATE_UNREADABLE =
  'Could not read the offline data saved on this device. Reload the page to check what is saved.';

/** Ends the warning sentence after `SyncMessages.savedWithoutFullMap`. */
const MAP_TILES_PROBLEMS: Record<Exclude<OfflineMapTiles, 'complete'>, string> = {
  missing: 'the offline map did not download',
  partial: 'part of the offline map did not save, so some areas will have no map',
  previous: 'the new offline map did not download, so the map still shows the previous one',
};

interface DownloadPageProps {
  cragData: CragData;
}

interface SyncMessages {
  success: string;
  /** Starts the warning shown instead of `success` when the map tiles did not fully save. */
  savedWithoutFullMap: string;
  logAction: string;
  fallbackError: string;
}

type OpStatus =
  | { phase: 'idle' }
  | { phase: 'running'; progress: OfflineProgress | null }
  | { phase: 'success'; message: string }
  /**
   * The pack saved, but its map tiles did not fully save. The retry hint is
   * added when rendering, because it depends on the connection at that time.
   */
  | { phase: 'warning'; message: string }
  | { phase: 'error'; message: string };

function formatDate(ts?: number): string {
  if (!ts) return '—';
  return formatDateTime(ts);
}

/** The Update button shows only online, so offline the hint asks to connect first. */
function retryMapHint(online: boolean): string {
  return online
    ? 'Tap Update offline data to try again.'
    : 'Connect to the internet, then tap Update offline data to try again.';
}

/**
 * Runs a size or quota read. A failure only hides that number, so it is
 * logged, not shown: it must not turn a finished download into an error.
 */
async function readOrUndefined<T>(what: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (e) {
    console.warn(`Could not read ${what}:`, e);
    return undefined;
  }
}

const DownloadPage: React.FC<DownloadPageProps> = ({ cragData }) => {
  const { crag } = useCrag();
  const cragId = crag?.id || '';
  const online = useOnlineStatus();
  const [downloaded, setDownloaded] = useState(false);
  const [manifest, setManifest] = useState<OfflineCragManifest | null>(null);
  const [op, setOp] = useState<OpStatus>({ phase: 'idle' });
  const [packSize, setPackSize] = useState<number | undefined>(undefined);
  const [deviceFree, setDeviceFree] = useState<number | undefined>(undefined);

  const busy = op.phase === 'running';
  const progress = op.phase === 'running' ? op.progress : null;

  const { needsUpdate, checking, refresh: refreshUpdateStatus } =
    useOfflineUpdateStatus(downloaded ? cragId : undefined);

  // Never throws. When the manifest cannot be read, what is saved is unknown,
  // so the page says so and shows only Download, which saves or updates the
  // pack either way. It never claims a copy is up to date, or offers to remove
  // one, that it could not read.
  const refreshState = useCallback(async () => {
    let offline: boolean;
    let saved: OfflineCragManifest | undefined;
    try {
      offline = await isCragOffline(cragId);
      saved = offline ? await getOfflineManifest(cragId) : undefined;
    } catch (e) {
      console.error(`Could not read the offline manifest for crag "${cragId}":`, e);
      setDownloaded(false);
      setManifest(null);
      setPackSize(undefined);
      setOp({ phase: 'error', message: STATE_UNREADABLE });
      return;
    }
    setDownloaded(offline);
    setManifest(saved ?? null);
    setPackSize(
      offline
        ? await readOrUndefined(`the offline pack size of crag "${cragId}"`, () =>
            estimateCragOfflineSize(cragId),
          )
        : undefined,
    );
    const est = await readOrUndefined('device storage', estimateStorage);
    setDeviceFree(
      est?.quota !== undefined && est.usage !== undefined
        ? Math.max(0, est.quota - est.usage)
        : undefined,
    );
    refreshUpdateStatus();
  }, [cragId, refreshUpdateStatus]);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  // Re-check outdated when live crag data may have changed (user is on this tab online)
  useEffect(() => {
    if (online && downloaded) {
      refreshUpdateStatus();
    }
  }, [cragData, online, downloaded, refreshUpdateStatus]);

  const runSyncOp = async (messages: SyncMessages) => {
    setOp({ phase: 'running', progress: null });
    try {
      const { mapTiles } = await syncCragOffline(cragId, (next) => {
        setOp({ phase: 'running', progress: next });
      });
      setOp(
        mapTiles === 'complete'
          ? { phase: 'success', message: messages.success }
          : {
              phase: 'warning',
              message: `${messages.savedWithoutFullMap}, but ${MAP_TILES_PROBLEMS[mapTiles]}.`,
            },
      );
      await refreshState();
    } catch (e) {
      console.error(`Failed to ${messages.logAction} crag "${cragId}":`, e);
      setOp({
        phase: 'error',
        message: e instanceof Error ? e.message : messages.fallbackError,
      });
    }
  };

  const handleDownload = () =>
    runSyncOp({
      success: 'This crag is ready for offline use.',
      savedWithoutFullMap: 'Routes and topo images are saved for offline use',
      logAction: 'download',
      fallbackError: 'Download failed',
    });

  const handleSync = () =>
    runSyncOp({
      success: 'Offline data updated.',
      savedWithoutFullMap: 'Routes and topo images are updated',
      logAction: 'sync offline',
      fallbackError: 'Update failed',
    });

  const handleRemove = async () => {
    if (!online) return;
    const confirmed = await confirm({
      title: 'Remove offline data',
      message: `Remove all offline data for ${cragData.name} from this device?\n\nYou will need internet to download it again.`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    setOp({ phase: 'running', progress: null });
    try {
      await removeCragOffline(cragId);
      setOp({ phase: 'idle' });
      await refreshState();
    } catch (e) {
      console.error(`Failed to remove offline crag "${cragId}":`, e);
      setOp({
        phase: 'error',
        message: e instanceof Error ? e.message : 'Remove failed',
      });
    }
  };

  const progressPercent =
    progress && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0;

  const showUpdateButton = downloaded && online && !checking && needsUpdate;

  return (
    <div className="download-tab">
      <h2>Download {cragData.name}</h2>

      <section className="download-tab__offline-section">
        <h3 className="download-tab__section-title">Use in the app without internet</h3>

        {op.phase === 'success' && (
          <p className="download-tab__success">{op.message}</p>
        )}
        {op.phase === 'warning' && (
          <p className="download-tab__warning">{`${op.message} ${retryMapHint(online)}`}</p>
        )}
        {op.phase === 'error' && (
          <p className="download-tab__error">{op.message}</p>
        )}

        {busy && progress && (
          <div className="download-tab__progress">
            <div className="download-tab__progress-bar">
              <div
                className="download-tab__progress-fill"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <p className="download-tab__progress-text">
              {progress.done} / {progress.total} — {progress.label}
            </p>
          </div>
        )}

        {!downloaded ? (
          <Button
            variant="primary"
            size="lg"
            fullWidth
            disabled={busy}
            onClick={handleDownload}
          >
            Download for offline
          </Button>
        ) : (
          <>
            {showUpdateButton && (
              <Button
                variant="warning"
                size="lg"
                fullWidth
                disabled={busy}
                onClick={handleSync}
              >
                Update offline data
              </Button>
            )}
            {downloaded && online && !checking && !showUpdateButton && (
              <p className="download-tab__up-to-date">
                Saved copy is up to date with the online guide.
              </p>
            )}
            {checking && online && (
              <p className="download-tab__checking">Checking for updates…</p>
            )}
            <Button
              variant="danger"
              size="lg"
              fullWidth
              disabled={busy || !online}
              onClick={handleRemove}
              title={
                !online
                  ? 'Connect to the internet before removing offline data'
                  : undefined
              }
            >
              Remove offline data
            </Button>
            {!online && (
              <p className="download-tab__remove-hint">
                Removal is disabled while offline so you don&apos;t lose your only saved copy.
              </p>
            )}
          </>
        )}

        {downloaded && manifest && (
          <p className="download-tab__meta">
            Last synced: {formatDate(manifest.lastSyncedAt)}
            <br />
            Offline pack size: {formatBytes(packSize)}
            {deviceFree !== undefined && (
              <>
                <br />
                Free on device: {formatBytes(deviceFree)}
              </>
            )}
          </p>
        )}

        <OfflineInstructions />
      </section>

      <section className="download-tab__files-section">
        <h3 className="download-tab__section-title">Files for other apps</h3>
        <p className="download-tab__files-hint">
          {online
            ? 'PDF and GPX files open or save outside this app. In-app offline mode is configured above.'
            : 'GPX files open or save outside this app. In-app offline mode is configured above.'}
        </p>

        <div className="download-tab__files-actions">
          {online && (
            <Button
              as="a"
              href={getCragGuideUrl(cragId)}
              variant="primary"
              size="lg"
              fullWidth
              target="_blank"
              rel="noopener noreferrer"
            >
              <MdPictureAsPdf size={20} aria-hidden="true" />
              Download PDF Guide
            </Button>
          )}

          <GpxDownloadButton />
        </div>
      </section>
    </div>
  );
};

export default DownloadPage;
