import type { ClientErrorReport } from '@crag-to-all/shared-crag';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiError';
import {
  APP_VERSION_ERROR_NAME,
  createErrorReporter,
  reportError,
  startErrorReporting,
  type ErrorReporterDeps,
  type SendResult,
} from './errorReporter';
import { EditTargetGoneError } from './saveWithRebase';

const OUTBOX_KEY = 'crag-explorer.errorOutbox';
const DAY_MS = 24 * 60 * 60 * 1000;

interface Harness {
  deps: ErrorReporterDeps;
  sent: Array<{ report: ClientErrorReport; token: string | null }>;
  storage: Map<string, string>;
  setOnline(online: boolean): void;
  setNow(now: number): void;
  setResult(result: SendResult): void;
}

function harness(overrides: Partial<ErrorReporterDeps> = {}): Harness {
  const storage = new Map<string, string>();
  const sent: Harness['sent'] = [];
  let online = true;
  let now = Date.UTC(2026, 11, 9, 10, 0);
  let result: SendResult = 'sent';
  const deps: ErrorReporterDeps = {
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value);
      },
      removeItem: (key) => {
        storage.delete(key);
      },
    },
    send: async (report, token) => {
      if (result !== 'retry') sent.push({ report, token });
      return result;
    },
    withLock: (run) => run(),
    getToken: async () => 'id-token',
    isOnline: () => online,
    now: () => now,
    release: 'abc123',
    pathname: () => '/roshka/sectors',
    standalone: () => false,
    ...overrides,
  };
  return {
    deps,
    sent,
    storage,
    setOnline: (next) => {
      online = next;
    },
    setNow: (next) => {
      now = next;
    },
    setResult: (next) => {
      result = next;
    },
  };
}

function outbox(storage: Map<string, string>): unknown[] {
  return JSON.parse(storage.get(OUTBOX_KEY) ?? '[]') as unknown[];
}

/** Runs one call at a time, in order, like a Web Lock shared by tabs. */
function sharedLock(): ErrorReporterDeps['withLock'] {
  let tail: Promise<void> = Promise.resolve();
  return (run) => {
    const result = tail.then(run);
    tail = result.catch(() => undefined);
    return result;
  };
}

describe('createErrorReporter', () => {
  it('sends a report with the page, the release, and the sign-in token', async () => {
    const { deps, sent, storage } = harness();
    const reporter = createErrorReporter(deps);
    const error = new TypeError("Cannot read properties of undefined (reading 'routes')");

    reporter.report(error, 'query', { cragId: 'roshka', context: { queryKey: 'crag' } });
    await reporter.flush();

    expect(sent).toEqual([{
      token: 'id-token',
      report: {
        kind: 'query',
        name: 'TypeError',
        message: "Cannot read properties of undefined (reading 'routes')",
        stack: error.stack,
        path: '/roshka/sectors',
        cragId: 'roshka',
        release: 'abc123',
        online: true,
        standalone: false,
        occurredAt: '2026-12-09T10:00:00.000Z',
        context: { queryKey: 'crag' },
      },
    }]);
    expect(outbox(storage)).toEqual([]);
  });

  it.each([
    ['an API error response', new ApiError('Failed to save crag (500)', 500, 'req-1')],
    ['a dropped connection in Chrome', new TypeError('Failed to fetch')],
    ['a dropped connection in Safari', new TypeError('Load failed')],
    ['a body cut off in Chrome', new TypeError('network error')],
    ['a body cut off in Firefox', new TypeError('Error in body stream')],
    ['a body cut off in Firefox, read as a stream', new TypeError('Error in input stream')],
    ['a lost connection in Safari', new TypeError('The network connection was lost.')],
    ['an offline phone in Safari', new TypeError('The Internet connection appears to be offline.')],
    ['a request timeout in Safari', new TypeError('The request timed out.')],
    ['a cache.put whose body was cut off in Chrome', new DOMException('Cache.put() encountered a network error', 'NetworkError')],
    ['a body cut off during an offline download', Object.assign(new Error('Could not save this crag'), { cause: new TypeError('network error') })],
    ['an abort', new DOMException('The operation was aborted.', 'AbortError')],
    ['a timeout', new DOMException('Timed out', 'TimeoutError')],
    ['a Firebase network failure', Object.assign(new Error('Firebase: Error'), { code: 'auth/network-request-failed' })],
    ['a wrapped network failure', Object.assign(new Error('Could not load this crag'), { cause: new TypeError('Failed to fetch') })],
    [
      'an offline load of a crag that was never saved',
      Object.assign(new Error('You are offline. Download this crag from the Download tab while you have internet.'), {
        cause: Object.assign(new Error('Failed to load crag data'), { cause: new TypeError('Failed to fetch') }),
      }),
    ],
    [
      'a crag that needs a newer app',
      Object.assign(new Error('This crag needs a newer version of the app.'), { name: APP_VERSION_ERROR_NAME }),
    ],
    ['a save of a sector that someone else deleted', new EditTargetGoneError('Someone else deleted this sector.')],
    ['ResizeObserver noise', new Error('ResizeObserver loop completed with undelivered notifications.')],
    ['a cross-origin script error', 'Script error.'],
  ])('skips %s', async (_name, error) => {
    const { deps, sent, storage } = harness();
    const reporter = createErrorReporter(deps);
    reporter.report(error, 'query');
    await reporter.flush();
    expect(sent).toEqual([]);
    expect(storage.has(OUTBOX_KEY)).toBe(false);
  });

  it.each([
    ['a missing offline field', new TypeError("Cannot read properties of undefined (reading 'offlineAssets')")],
    ['a missing offline function', new TypeError('getOfflineManifest is not a function')],
    ['a body read twice', new TypeError("Failed to execute 'json' on 'Response': body stream already read")],
    ['an app error worded like a network failure', new Error('network error')],
    ['a full storage quota', new DOMException('Quota exceeded.', 'QuotaExceededError')],
    ['an error status from in front of crag-api, with no request id', new ApiError('Failed to load crag (503)', 503)],
  ])('reports %s', async (_name, error) => {
    const { deps, sent } = harness();
    const reporter = createErrorReporter(deps);
    reporter.report(error, 'offline-sync');
    await reporter.flush();
    expect(sent.map(({ report }) => report.message)).toEqual([error.message]);
  });

  it('reports the cause of a wrapped bug after its stack', async () => {
    const { deps, sent } = harness();
    const reporter = createErrorReporter(deps);
    const cause = new TypeError('x is not a function');
    reporter.report(Object.assign(new Error('Could not load this crag'), { cause }), 'query');
    await reporter.flush();
    expect(sent[0]!.report.stack).toContain(`Caused by: ${cause.stack}`);
  });

  it('reports the same error once per page load', async () => {
    const { deps, sent } = harness();
    const reporter = createErrorReporter(deps);
    const report = () => reporter.report(new Error('Broken'), 'react-caught');
    report();
    report();
    await reporter.flush();
    reporter.report(new Error('Broken'), 'query');
    await reporter.flush();
    expect(sent.map(({ report: sentReport }) => sentReport.kind)).toEqual(['react-caught', 'query']);
  });

  it('keeps reports while offline and sends them when back online', async () => {
    const h = harness();
    const reporter = createErrorReporter(h.deps);
    h.setOnline(false);
    reporter.report(new Error('First'), 'offline-sync');
    reporter.report(new Error('Second'), 'offline-sync');
    await reporter.flush();
    expect(h.sent).toEqual([]);
    expect(outbox(h.storage)).toHaveLength(2);

    h.setOnline(true);
    await reporter.flush();
    expect(h.sent.map(({ report }) => report.message)).toEqual(['First', 'Second']);
    expect(h.sent[0]!.report.online).toBe(false);
    expect(outbox(h.storage)).toEqual([]);
  });

  it('sends reports a previous page load left behind', async () => {
    const first = harness();
    first.setOnline(false);
    createErrorReporter(first.deps).report(new Error('Left behind'), 'window-error');

    const second = harness({ storage: first.deps.storage });
    await createErrorReporter(second.deps).flush();
    expect(second.sent.map(({ report }) => report.message)).toEqual(['Left behind']);
  });

  it('sends a report once when two tabs flush the shared outbox together', async () => {
    const h = harness({ withLock: sharedLock() });
    const firstTab = createErrorReporter(h.deps);
    const secondTab = createErrorReporter(h.deps);
    h.setOnline(false);
    firstTab.report(new Error('Queued offline'), 'offline-sync');
    await firstTab.flush();

    h.setOnline(true);
    await Promise.all([firstTab.flush(), secondTab.flush()]);
    expect(h.sent.map(({ report }) => report.message)).toEqual(['Queued offline']);
    expect(outbox(h.storage)).toEqual([]);
  });

  it('keeps a report the server could not take, and drops one it rejected', async () => {
    const h = harness();
    const reporter = createErrorReporter(h.deps);
    h.setResult('retry');
    reporter.report(new Error('Later'), 'query');
    await reporter.flush();
    expect(outbox(h.storage)).toHaveLength(1);

    h.setResult('drop');
    await reporter.flush();
    expect(outbox(h.storage)).toEqual([]);
  });

  it('keeps the newest 20 reports for at most 7 days', async () => {
    const h = harness();
    const reporter = createErrorReporter(h.deps);
    h.setOnline(false);
    for (let i = 0; i < 25; i += 1) reporter.report(new Error(`Error ${i}`), 'query');
    const kept = outbox(h.storage) as Array<{ report: ClientErrorReport }>;
    expect(kept).toHaveLength(20);
    expect(kept[0]!.report.message).toBe('Error 5');

    h.setNow(Date.UTC(2026, 11, 9, 10, 0) + 7 * DAY_MS);
    h.setOnline(true);
    await reporter.flush();
    expect(h.sent).toEqual([]);
  });

  it('keeps reports in memory when storage fails', async () => {
    const h = harness({
      storage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
    });
    const reporter = createErrorReporter(h.deps);
    h.setOnline(false);
    reporter.report(new Error('In memory'), 'query');
    h.setOnline(true);
    await reporter.flush();
    expect(h.sent.map(({ report }) => report.message)).toEqual(['In memory']);
  });

  it('removes a stored outbox that is not JSON and keeps using storage', async () => {
    const h = harness();
    h.storage.set(OUTBOX_KEY, '{not json');
    const reporter = createErrorReporter(h.deps);
    h.setOnline(false);
    reporter.report(new Error('After a bad write'), 'query');

    const kept = outbox(h.storage) as Array<{ report: ClientErrorReport }>;
    expect(kept.map(({ report }) => report.message)).toEqual(['After a bad write']);
  });

  it('removes the stored reports when storage fills up, so the next page load does not send them again', async () => {
    const stored = new Map<string, string>();
    let full = false;
    const storage: ErrorReporterDeps['storage'] = {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => {
        if (full) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
        stored.set(key, value);
      },
      removeItem: (key) => {
        stored.delete(key);
      },
    };
    const h = harness({ storage });
    const reporter = createErrorReporter(h.deps);
    h.setOnline(false);
    reporter.report(new Error('Stored'), 'query');
    full = true;
    reporter.report(new Error('Did not fit'), 'query');
    expect(stored.has(OUTBOX_KEY)).toBe(false);

    h.setOnline(true);
    await reporter.flush();
    expect(h.sent.map(({ report }) => report.message)).toEqual(['Stored', 'Did not fit']);

    const nextPageLoad = harness({ storage });
    await createErrorReporter(nextPageLoad.deps).flush();
    expect(nextPageLoad.sent).toEqual([]);
  });

  it('sends without a token when it cannot be read, and never throws', async () => {
    const h = harness({
      getToken: async () => {
        throw new Error('no auth');
      },
    });
    const reporter = createErrorReporter(h.deps);
    reporter.report(new Error('Anonymous'), 'query');
    await reporter.flush();
    expect(h.sent[0]!.token).toBeNull();

    const failing = createErrorReporter({ ...h.deps, send: async () => { throw new Error('send failed'); } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => failing.report(new Error('Boom'), 'query')).not.toThrow();
    await expect(failing.flush()).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });

  it('trims a report to fit the server limit', async () => {
    const { deps, sent } = harness();
    const reporter = createErrorReporter(deps);
    const error = new Error('m'.repeat(5000));
    error.stack = `Error\n${'    at frame (app.js:1:1)\n'.repeat(1000)}`;
    reporter.report(error, 'react-caught', { componentStack: 'c'.repeat(9000) });
    await reporter.flush();
    const { report } = sent[0]!;
    expect(new TextEncoder().encode(JSON.stringify(report)).length).toBeLessThanOrEqual(16 * 1024);
    expect(report.message.length).toBeLessThanOrEqual(2000);
  });

  it('trims a long page path to what crag-api keeps', async () => {
    const { deps, sent } = harness({ pathname: () => `/${'p'.repeat(20_000)}` });
    const reporter = createErrorReporter(deps);
    reporter.report(new Error('On a long path'), 'window-error');
    await reporter.flush();
    const { report } = sent[0]!;
    expect(report.path).toHaveLength(1000);
    expect(new TextEncoder().encode(JSON.stringify(report)).length).toBeLessThanOrEqual(16 * 1024);
  });
});

describe('startErrorReporting', () => {
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
    localStorage.clear();
  });

  it('does nothing before it starts', () => {
    reportError(new Error('Too early'), 'query');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts uncaught errors and unhandled rejections to crag-api', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    stop = startErrorReporting({ getToken: async () => null });

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('Uncaught'), message: 'Uncaught' }));
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(rejection, 'reason', { value: new Error('Unhandled') });
    window.dispatchEvent(rejection);

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const bodies = vi.mocked(fetch).mock.calls.map(([url, init]) => {
      expect(url).toBe('/api/client-errors');
      expect(init).toMatchObject({ method: 'POST', keepalive: true, signal: expect.any(AbortSignal) });
      return JSON.parse(String(init?.body)) as ClientErrorReport;
    });
    expect(bodies.map(({ kind, message, release }) => ({ kind, message, release }))).toEqual([
      { kind: 'window-error', message: 'Uncaught', release: 'dev' },
      { kind: 'unhandled-rejection', message: 'Unhandled', release: 'dev' },
    ]);
  });
});
