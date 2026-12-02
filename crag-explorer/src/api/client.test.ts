import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../test/helpers';
import { getAccessToken } from './auth';
import { apiFetch, getCrag, IndexHttpError, listCrags } from './client';

vi.mock('./auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => null),
}));

const CONNECTION_RETRY_DELAY_MS = 1000;

/** How fetch fails when the connection drops. */
function connectionLost(): TypeError {
  return new TypeError('Failed to fetch');
}

/** Fakes only the timers the retry pause and the headers timeout use. */
function useFakeTimeouts(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** Resolves once the first attempt has failed and the retry pause has started. */
async function retryPauseStarted(): Promise<void> {
  await vi.waitFor(() => {
    expect(console.warn).toHaveBeenCalled();
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(getAccessToken).mockReset();
  vi.mocked(getAccessToken).mockResolvedValue(null);
});

describe('reads after a dropped connection', () => {
  it('sends the read once more after a short pause', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch)
      .mockRejectedValueOnce(connectionLost())
      .mockResolvedValueOnce(jsonResponse([]));
    useFakeTimeouts();

    const pending = listCrags();
    await retryPauseStarted();
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CONNECTION_RETRY_DELAY_MS);

    await expect(pending).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fails when the retry fails too', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValue(connectionLost());
    useFakeTimeouts();

    const pending = listCrags();
    const failed = expect(pending).rejects.toBeInstanceOf(TypeError);
    await retryPauseStarted();
    await vi.advanceTimersByTimeAsync(CONNECTION_RETRY_DELAY_MS);

    await failed;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry an error status or another error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'unavailable' }, 503));
    await expect(listCrags()).rejects.toBeInstanceOf(IndexHttpError);

    vi.mocked(fetch).mockRejectedValueOnce(new DOMException('aborted', 'AbortError'));
    await expect(listCrags()).rejects.toMatchObject({ name: 'AbortError' });

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps the pause and the retry inside the headers timeout', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValue(connectionLost());
    useFakeTimeouts();

    const pending = getCrag('roshka', {}, { headersTimeoutMs: CONNECTION_RETRY_DELAY_MS / 2 });
    const timedOut = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
    await retryPauseStarted();
    await vi.advanceTimersByTimeAsync(CONNECTION_RETRY_DELAY_MS / 2);

    await timedOut;
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('apiFetch', () => {
  it('sends the sign-in token and the caller signal', async () => {
    vi.mocked(getAccessToken).mockResolvedValue('id-token');
    vi.mocked(fetch).mockResolvedValue(new Response('{}'));
    const controller = new AbortController();

    await apiFetch('/api/crags', { signal: controller.signal });

    const init = vi.mocked(fetch).mock.calls[0][1];
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer id-token');
    expect(init?.signal).toBe(controller.signal);
  });

  it('stops waiting for a token refresh when the signal aborts', async () => {
    vi.mocked(getAccessToken).mockReturnValue(new Promise(() => {}));
    const controller = new AbortController();
    const reason = new DOMException('timed out', 'TimeoutError');

    const pending = apiFetch('/api/crags', { signal: controller.signal });
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not read the token when the signal has already aborted', async () => {
    await expect(
      apiFetch('/api/crags', { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
