import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppOnlineProvider } from '../../context/AppOnlineContext';
import { ConfirmProvider } from '../../context/ConfirmContext';
import { CragContext } from '../../context/CragContext';
import { SAMPLE_CRAG_ID, sampleCragData, sampleCrags } from '../../test/fixtures/cragData';
import { chooseConfirm, setNavigatorOnLine } from '../../test/helpers';
import {
  estimateCragOfflineSize,
  estimateStorage,
  getOfflineManifest,
  isCragOffline,
  syncCragOffline,
} from '../../utils/offline';
import { isOfflineDataOutdated } from '../../utils/offline/offlineCrag';
import DownloadPage from './DownloadPage';

vi.mock('../../utils/offline', () => ({
  estimateCragOfflineSize: vi.fn(),
  estimateStorage: vi.fn(),
  getOfflineManifest: vi.fn(),
  isCragOffline: vi.fn(),
  removeCragOffline: vi.fn(),
  syncCragOffline: vi.fn(),
}));

// useOfflineUpdateStatus reads it from offlineCrag, not through the barrel.
vi.mock('../../utils/offline/offlineCrag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/offline/offlineCrag')>()),
  isOfflineDataOutdated: vi.fn(),
}));

const cragOffline = vi.mocked(isCragOffline);
const outdated = vi.mocked(isOfflineDataOutdated);
const manifest = vi.mocked(getOfflineManifest);
const packSize = vi.mocked(estimateCragOfflineSize);
const storage = vi.mocked(estimateStorage);
const sync = vi.mocked(syncCragOffline);

function renderDownloadPage() {
  return render(
    <ConfirmProvider>
      <AppOnlineProvider>
        <CragContext.Provider
          value={{
            crag: sampleCrags[0],
            getUrl: (url: string) => url,
          }}
        >
          <DownloadPage cragData={sampleCragData} />
        </CragContext.Provider>
      </AppOnlineProvider>
    </ConfirmProvider>,
  );
}

describe('DownloadPage update and remove states', () => {
  beforeEach(() => {
    cragOffline.mockResolvedValue(true);
    outdated.mockResolvedValue(false);
    manifest.mockResolvedValue({
      cragId: SAMPLE_CRAG_ID,
      cragName: 'Test Crag',
      imageFiles: [],
      downloadedAt: 1,
      lastSyncedAt: 2,
      contentHash: 'abc',
    });
    packSize.mockResolvedValue(1024);
    storage.mockResolvedValue({ usage: 1, quota: 10 });
  });

  it('shows Update when the saved pack is outdated and online', async () => {
    outdated.mockResolvedValue(true);
    renderDownloadPage();

    expect(
      await screen.findByRole('button', { name: 'Update offline data' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Remove offline data' }),
    ).toBeEnabled();
    expect(
      screen.queryByText(/Saved copy is up to date/),
    ).not.toBeInTheDocument();
  });

  it('says the saved state is unknown instead of showing a stale one when the manifest read fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    manifest.mockRejectedValue(new Error('IndexedDB blocked'));
    renderDownloadPage();

    expect(
      await screen.findByText(/Could not read the offline data saved on this device/),
    ).toHaveClass('download-tab__error');
    expect(screen.queryByText(/Saved copy is up to date/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove offline data' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download for offline' })).toBeEnabled();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('Could not read the offline manifest'),
      expect.any(Error),
    );
    error.mockRestore();
  });

  it('drops the up-to-date line and Remove when the read after a removal fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderDownloadPage();
    expect(await screen.findByText(/Saved copy is up to date/)).toBeInTheDocument();

    cragOffline.mockRejectedValue(new Error('IndexedDB blocked'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove offline data' }));
    chooseConfirm('Remove offline data', 'Remove');

    expect(
      await screen.findByText(/Could not read the offline data saved on this device/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Saved copy is up to date/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove offline data' })).not.toBeInTheDocument();
    error.mockRestore();
  });

  it('disables Remove while offline so the only saved copy is kept', async () => {
    setNavigatorOnLine(false);
    renderDownloadPage();

    const remove = await screen.findByRole('button', {
      name: 'Remove offline data',
    });
    expect(remove).toBeDisabled();
    expect(remove).toHaveAttribute(
      'title',
      'Connect to the internet before removing offline data',
    );
    expect(
      screen.getByText(/Removal is disabled while offline/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Update offline data' }),
    ).not.toBeInTheDocument();
  });
});

describe('DownloadPage sync result', () => {
  beforeEach(() => {
    cragOffline.mockResolvedValue(false);
    outdated.mockResolvedValue(false);
    manifest.mockResolvedValue(undefined);
    packSize.mockResolvedValue(undefined);
    storage.mockResolvedValue({ usage: 1, quota: 10 });
  });

  it('says the crag is ready when the whole pack downloads', async () => {
    sync.mockResolvedValue({ mapTiles: 'complete' });
    renderDownloadPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Download for offline' }));

    expect(
      await screen.findByText('This crag is ready for offline use.'),
    ).toBeInTheDocument();
  });

  it('still says ready when reading storage fails after the pack saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sync.mockImplementation(async () => {
      storage.mockRejectedValue(new Error('quota unavailable'));
      return { mapTiles: 'complete' };
    });
    renderDownloadPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Download for offline' }));

    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not read device storage'),
        expect.any(Error),
      ),
    );
    expect(screen.getByText('This crag is ready for offline use.')).toBeInTheDocument();
    expect(screen.queryByText('quota unavailable')).not.toBeInTheDocument();
    warn.mockRestore();
  });

  it('warns instead of saying ready when the map tiles did not download', async () => {
    sync.mockResolvedValue({ mapTiles: 'missing' });
    renderDownloadPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Download for offline' }));

    const warning = await screen.findByText(/the offline map did not download/);
    expect(warning).toHaveClass('download-tab__warning');
    expect(warning).toHaveTextContent(
      'Routes and topo images are saved for offline use, but the offline map did not download. Tap Update offline data to try again.',
    );
    expect(
      screen.queryByText('This crag is ready for offline use.'),
    ).not.toBeInTheDocument();
  });

  it('says only part of the map is missing when some tiles did not save', async () => {
    sync.mockResolvedValue({ mapTiles: 'partial' });
    renderDownloadPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Download for offline' }));

    const warning = await screen.findByText(/part of the offline map did not save/);
    expect(warning).toHaveTextContent('some areas will have no map');
    expect(warning).not.toHaveTextContent('did not download');
  });

  it('warns after an update that the map still shows the previous tiles', async () => {
    cragOffline.mockResolvedValue(true);
    outdated.mockResolvedValue(true);
    sync.mockResolvedValue({ mapTiles: 'previous' });
    renderDownloadPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Update offline data' }));

    expect(
      await screen.findByText(
        /Routes and topo images are updated, but the new offline map did not download, so the map still shows the previous one/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Offline data updated.')).not.toBeInTheDocument();
  });

  it('asks to connect first when the connection drops before the result', async () => {
    sync.mockImplementation(async () => {
      setNavigatorOnLine(false);
      window.dispatchEvent(new Event('offline'));
      return { mapTiles: 'missing' };
    });
    renderDownloadPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Download for offline' }));

    expect(await screen.findByText(/the offline map did not download/)).toHaveTextContent(
      'Connect to the internet, then tap Update offline data to try again.',
    );
  });
});
