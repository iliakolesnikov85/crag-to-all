import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { getAccessToken } from '../../api/auth';
import { getCragGpxUrl } from '../../api/client';
import { CragContext, EMPTY_CRAG_CONTEXT } from '../../context/CragContext';
import { SAMPLE_CRAG_ID } from '../../test/fixtures/cragData';
import { okResponse } from '../../test/helpers';
import { getOfflineCacheName } from '../../utils/offline';
import GpxDownloadButton from './GpxDownloadButton';

vi.mock('../../api/auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => null),
}));

const SAVED_GPX = '<gpx>saved</gpx>';

function renderButton(): void {
  render(
    <CragContext.Provider
      value={{
        ...EMPTY_CRAG_CONTEXT,
        crag: { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', published: false },
      }}
    >
      <GpxDownloadButton />
    </CragContext.Provider>,
  );
}

function stubDownload(): MockInstance<typeof URL.createObjectURL> {
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:gpx');
}

function downloadedText(createObjectURL: MockInstance<typeof URL.createObjectURL>): Promise<string> {
  return (createObjectURL.mock.calls[0][0] as Blob).text();
}

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(getAccessToken).mockResolvedValue(null);
  vi.restoreAllMocks();
});

describe('GpxDownloadButton', () => {
  it('sends the sign-in token so members can export a hidden crag', async () => {
    vi.mocked(getAccessToken).mockResolvedValue('test-token');
    vi.mocked(fetch).mockResolvedValue(okResponse('<gpx>live</gpx>'));
    const createObjectURL = stubDownload();

    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Download GPX' }));

    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const [input, init] = vi.mocked(fetch).mock.calls[0];
    expect(input).toBe(getCragGpxUrl(SAMPLE_CRAG_ID));
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-token');
    expect(await downloadedText(createObjectURL)).toBe('<gpx>live</gpx>');
  });

  it('clicks an attached link and keeps the blob URL until the download has read it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.mocked(fetch).mockResolvedValue(okResponse('<gpx>live</gpx>'));
    const createObjectURL = stubDownload();
    const attachedOnClick: boolean[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      attachedOnClick.push(this.isConnected);
    });
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL');

    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Download GPX' }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());

    expect(attachedOnClick).toEqual([true]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(40_000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:gpx');
  });

  it('downloads the saved pack GPX when the API fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cache = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    await cache.put(getCragGpxUrl(SAMPLE_CRAG_ID), okResponse(SAVED_GPX));
    vi.mocked(fetch).mockResolvedValue(new Response('nope', { status: 404 }));
    const createObjectURL = stubDownload();

    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Download GPX' }));

    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    expect(await downloadedText(createObjectURL)).toBe(SAVED_GPX);
  });

  it('creates no offline cache when the API fails and no pack is saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValue(new Response('nope', { status: 404 }));
    const createObjectURL = stubDownload();

    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Download GPX' }));

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(await caches.has(getOfflineCacheName(SAMPLE_CRAG_ID))).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
