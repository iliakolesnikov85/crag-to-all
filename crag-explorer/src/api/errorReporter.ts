import {
  CLIENT_ERROR_MAX_BODY_BYTES,
  CLIENT_ERROR_MAX_MESSAGE,
  CLIENT_ERROR_MAX_NAME,
  CLIENT_ERROR_MAX_PATH,
  CLIENT_ERROR_MAX_STACK,
  type ClientErrorReport,
} from '@crag-to-all/shared-crag';
import { ApiError } from './apiError';
import { apiUrl } from './apiUrl';

const REPORT_PATH = '/api/client-errors';
const OUTBOX_KEY = 'crag-explorer.errorOutbox';
/** Reports kept while offline. Older ones go first. */
const OUTBOX_MAX = 20;
const OUTBOX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Distinct errors reported per page load. A broken page should not send hundreds. */
const SEEN_MAX = 50;
/** React component stacks are long. The top frames say enough. */
const MAX_COMPONENT_STACK = 2048;
/** Below crag-api's limit, with room for multibyte text. */
const MAX_REPORT_BYTES = CLIENT_ERROR_MAX_BODY_BYTES - 2 * 1024;
/**
 * A send with no answer by then is tried again later. A stalled connection
 * would otherwise hold the outbox lock, which every tab shares, for minutes.
 */
const SEND_TIMEOUT_MS = 15_000;
/**
 * The TypeError messages of a fetch that lost the network, before the response
 * or partway through its body, in Chrome, Firefox, and Safari. Exact messages,
 * not words: a bug such as "Cannot read properties of undefined (reading
 * 'offlineAssets')" or "body stream already read" must still be reported.
 * Safari words some of them in the device language, and those still get through.
 */
const NETWORK_FAILURE_MESSAGES: ReadonlySet<string> = new Set([
  // No response.
  'Failed to fetch',
  'NetworkError when attempting to fetch resource.',
  'Load failed',
  'Network request failed',
  // The body was cut off.
  'network error',
  'Error in body stream',
  'Error in input stream',
  // Safari's reasons, from NSURLError.
  'The network connection was lost.',
  'The Internet connection appears to be offline.',
  'The request timed out.',
  'Could not connect to the server.',
  'A server with the specified hostname could not be found.',
  'A data connection is not currently allowed.',
  'cancelled',
]);
/**
 * NetworkError is the DOMException of Chrome's cache.put() when the body it reads is cut off.
 * EditConflictError is two people changing the same thing, which the editor shows them.
 * EditTargetGoneError is a save of something that someone else deleted meanwhile.
 */
const SKIPPED_ERROR_NAMES: ReadonlySet<string> = new Set([
  'AbortError',
  'TimeoutError',
  'NetworkError',
  'EditConflictError',
  'EditTargetGoneError',
]);
/** Firebase Auth codes for a weak signal or a user's own mistake, not a bug. */
const SKIPPED_ERROR_CODES: ReadonlySet<string> = new Set([
  'auth/network-request-failed',
  'auth/too-many-requests',
  'auth/user-token-expired',
  'auth/requires-recent-login',
  'auth/user-disabled',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/popup-blocked',
  'auth/invalid-credential',
  'auth/wrong-password',
  'auth/user-not-found',
  'auth/email-already-in-use',
  'auth/weak-password',
  'auth/invalid-email',
]);
/** Browser noise that says nothing about the app. */
const SKIPPED_MESSAGES: readonly RegExp[] = [/^ResizeObserver loop/, /^Script error\.?$/];

let active: ErrorReporter | null = null;

interface OutboxEntry {
  id: string;
  queuedAt: number;
  report: ClientErrorReport;
}

interface ErrorFacts {
  name?: string;
  message: string;
  stack?: string;
  code?: string;
  cause?: unknown;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function describeError(error: unknown): ErrorFacts {
  if (typeof error === 'string') return { message: error };
  if (error && typeof error === 'object') {
    const value = error as { name?: unknown; message?: unknown; stack?: unknown; code?: unknown; cause?: unknown };
    if (typeof value.message === 'string') {
      return {
        name: optionalString(value.name),
        message: value.message,
        stack: optionalString(value.stack),
        code: optionalString(value.code),
        cause: value.cause,
      };
    }
  }
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

/**
 * Not a bug in the app: crag-api already logged it, or the network dropped,
 * or the user left. These are common offline and would bury real errors.
 */
function isExpected(error: unknown, depth = 0): boolean {
  // An error status with no request id came from in front of crag-api, such as
  // a 503 from App Hosting, and crag-api never logged it.
  if (error instanceof ApiError) return error.requestId !== null;
  const facts = describeError(error);
  if (facts.name && SKIPPED_ERROR_NAMES.has(facts.name)) return true;
  if (facts.name === APP_VERSION_ERROR_NAME) return true;
  if (facts.code && SKIPPED_ERROR_CODES.has(facts.code)) return true;
  if (facts.name === 'TypeError' && NETWORK_FAILURE_MESSAGES.has(facts.message)) return true;
  if (SKIPPED_MESSAGES.some((pattern) => pattern.test(facts.message))) return true;
  return depth < 3 && facts.cause !== undefined && isExpected(facts.cause, depth + 1);
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function byteLength(report: ClientErrorReport): number {
  return new TextEncoder().encode(JSON.stringify(report)).length;
}

/** Shrinks the long fields when a report would be over crag-api's limit. */
function fitReport(report: ClientErrorReport): ClientErrorReport {
  if (byteLength(report) <= MAX_REPORT_BYTES) return report;
  const { componentStack: _componentStack, context: _context, ...rest } = report;
  return {
    ...rest,
    message: clip(report.message, 500),
    ...(report.stack ? { stack: clip(report.stack, CLIENT_ERROR_MAX_STACK / 2) } : {}),
  };
}

/** The stack, with the cause's stack after it, as Node prints them. */
function stackWithCause(facts: ErrorFacts): string | undefined {
  if (facts.cause === undefined) return facts.stack;
  const cause = describeError(facts.cause);
  const causeText = cause.stack ?? [cause.name, cause.message].filter(Boolean).join(': ');
  return [facts.stack, `Caused by: ${causeText}`].filter(Boolean).join('\n');
}

function buildReport(
  error: unknown,
  kind: string,
  details: ReportDetails,
  deps: ErrorReporterDeps,
): ClientErrorReport {
  const facts = describeError(error);
  const stack = stackWithCause(facts);
  return fitReport({
    kind,
    ...(facts.name ? { name: clip(facts.name, CLIENT_ERROR_MAX_NAME) } : {}),
    message: clip(facts.message, CLIENT_ERROR_MAX_MESSAGE),
    ...(stack ? { stack: clip(stack, CLIENT_ERROR_MAX_STACK) } : {}),
    ...(details.componentStack
      ? { componentStack: clip(details.componentStack, MAX_COMPONENT_STACK) }
      : {}),
    path: clip(deps.pathname(), CLIENT_ERROR_MAX_PATH),
    ...(details.cragId ? { cragId: details.cragId } : {}),
    release: deps.release,
    online: deps.isOnline(),
    standalone: deps.standalone(),
    ...(details.requestId ? { requestId: details.requestId } : {}),
    occurredAt: new Date(deps.now()).toISOString(),
    ...(details.context ? { context: details.context } : {}),
  });
}

/**
 * One page load reports an error once, even when a re-render throws it again.
 * The same kind, message, and throwing frame make the same error.
 */
function fingerprint(report: ClientErrorReport): string {
  const topFrame = report.stack?.split('\n').find((line) => /^\s*at\s|@/.test(line)) ?? '';
  return [report.kind, report.name ?? '', report.message, topFrame.trim()].join('|');
}

function isOutboxEntry(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<OutboxEntry>;
  return typeof entry.id === 'string'
    && typeof entry.queuedAt === 'number'
    && typeof entry.report === 'object'
    && entry.report !== null;
}

/**
 * Reports kept in localStorage, so they survive going offline and closing the
 * tab. After any storage failure, such as a full quota or a blocked storage,
 * they stay in memory for the rest of the page load. A failed write also
 * removes the stored list: memory sends those reports now, and the next page
 * load must not find them and send them again. A stored list that is not JSON
 * is removed, and storage stays in use.
 */
function createOutbox(storage: ErrorReporterDeps['storage']) {
  let memory: OutboxEntry[] = [];
  /** Null once storage has failed. */
  let store = storage;

  function forgetStored(failed: NonNullable<typeof store>): void {
    try {
      failed.removeItem(OUTBOX_KEY);
    } catch {
      // Storage is blocked. Nothing more to do.
    }
  }

  return {
    load(): OutboxEntry[] {
      if (!store) return memory;
      let stored: string | null;
      try {
        stored = store.getItem(OUTBOX_KEY);
      } catch {
        store = null;
        return memory;
      }
      try {
        const parsed: unknown = JSON.parse(stored ?? '[]');
        memory = Array.isArray(parsed) ? parsed.filter(isOutboxEntry) : [];
      } catch {
        // Left in place, it would fail every later page load the same way.
        forgetStored(store);
        memory = [];
      }
      return memory;
    },
    save(entries: OutboxEntry[]): void {
      memory = entries;
      if (!store) return;
      try {
        store.setItem(OUTBOX_KEY, JSON.stringify(entries));
      } catch {
        forgetStored(store);
        store = null;
      }
    },
  };
}

async function sendReport(report: ClientErrorReport, token: string | null): Promise<SendResult> {
  try {
    const response = await fetch(apiUrl(REPORT_PATH), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(report),
      // Lets a report sent as the page closes still go out.
      keepalive: true,
      // Safari before 16 has no AbortSignal.timeout. A timeout rejects, so the report is retried.
      ...(typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(SEND_TIMEOUT_MS) } : {}),
    });
    if (response.ok) return 'sent';
    if (response.status === 408 || response.status === 429 || response.status >= 500) return 'retry';
    return 'drop';
  } catch {
    return 'retry';
  }
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isStandalone(): boolean {
  const iosStandalone = (navigator as { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/**
 * Runs `run` under a Web Lock shared by every tab of the app, since they share
 * the outbox. Runs it unlocked where Web Locks are missing, as on plain http.
 */
function withOutboxLock(run: () => Promise<void>): Promise<void> {
  const locks: LockManager | undefined = navigator.locks;
  return locks ? locks.request(OUTBOX_KEY, run) : run();
}

/**
 * Name an error this to keep it out of reports. Such an error asks the user to
 * reload for a newer app or to update a saved crag, which every data protocol
 * change causes on clients still running the old app.
 */
export const APP_VERSION_ERROR_NAME = 'AppVersionError';

/** What the result of one send means for the outbox. */
export type SendResult = 'sent' | 'retry' | 'drop';

export interface ReportDetails {
  /** React's component stack, for render errors. */
  componentStack?: string;
  cragId?: string;
  /** `X-Request-Id` of a related API response. */
  requestId?: string;
  /** A few small facts, such as which offline step failed. */
  context?: ClientErrorReport['context'];
}

export interface ErrorReporterDeps {
  /** Null when localStorage is blocked. Reports then wait in memory. */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  send: (report: ClientErrorReport, token: string | null) => Promise<SendResult>;
  /**
   * Runs one pass over the outbox while no other tab runs one, so two tabs
   * that flush together do not send the same report twice.
   */
  withLock: (run: () => Promise<void>) => Promise<void>;
  getToken: () => Promise<string | null>;
  isOnline: () => boolean;
  now: () => number;
  release: string;
  pathname: () => string;
  standalone: () => boolean;
}

export interface ErrorReporter {
  /** Queues the error and starts sending. Never throws. */
  report(error: unknown, kind: string, details?: ReportDetails): void;
  /** Sends the waiting reports, oldest first. Stops at the first one to retry later. */
  flush(): Promise<void>;
}

export function createErrorReporter(deps: ErrorReporterDeps): ErrorReporter {
  const outbox = createOutbox(deps.storage);
  const seen = new Set<string>();
  let flushing: Promise<void> | null = null;
  /** A flush was asked for while one ran, whose drain may have passed the new report. */
  let flushAgain = false;
  let sequence = 0;

  function pending(): OutboxEntry[] {
    const now = deps.now();
    return outbox
      .load()
      .filter((entry) => now - entry.queuedAt < OUTBOX_MAX_AGE_MS)
      .slice(-OUTBOX_MAX);
  }

  async function readToken(): Promise<string | null> {
    try {
      return await deps.getToken();
    } catch {
      return null;
    }
  }

  /** Reads the outbox again before each send, since another tab may have sent or added reports. */
  async function drain(): Promise<void> {
    const attempted = new Set<string>();
    let token: Promise<string | null> | null = null;
    while (deps.isOnline()) {
      const next = pending().find((entry) => !attempted.has(entry.id));
      if (!next) return;
      attempted.add(next.id);
      token ??= readToken();
      const result = await deps.send(next.report, await token);
      if (result === 'retry') return;
      outbox.save(pending().filter((entry) => entry.id !== next.id));
    }
  }

  /** One drain at a time. Drains again when asked while it ran. */
  function flush(): Promise<void> {
    if (flushing) {
      flushAgain = true;
      return flushing;
    }
    flushing = (async () => {
      try {
        do {
          flushAgain = false;
          await deps.withLock(drain);
        } while (flushAgain);
      } catch (failure) {
        console.warn('Could not send error reports:', failure);
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  function report(error: unknown, kind: string, details: ReportDetails = {}): void {
    try {
      if (isExpected(error)) return;
      const built = buildReport(error, kind, details, deps);
      const key = fingerprint(built);
      if (seen.has(key) || seen.size >= SEEN_MAX) return;
      seen.add(key);
      const queuedAt = deps.now();
      sequence += 1;
      // Unique across tabs, which share the outbox.
      const id = `${queuedAt}-${sequence}-${Math.random().toString(36).slice(2, 8)}`;
      outbox.save([...pending(), { id, queuedAt, report: built }].slice(-OUTBOX_MAX));
      void flush();
    } catch (failure) {
      console.warn('Could not report an error:', failure);
    }
  }

  return { report, flush };
}

/**
 * Sends `error` to crag-api once `startErrorReporting` has run, and does
 * nothing before that, as in tests. Never throws. Network failures and the
 * API error responses crag-api logged itself are skipped.
 */
export function reportError(error: unknown, kind: string, details?: ReportDetails): void {
  active?.report(error, kind, details);
}

/**
 * Reports uncaught errors and unhandled rejections, and sends reports left in
 * the outbox now and whenever the browser comes back online. Returns a stop
 * function.
 */
export function startErrorReporting(options: { getToken: () => Promise<string | null> }): () => void {
  if (active) return () => undefined;
  const reporter = createErrorReporter({
    storage: browserStorage(),
    send: sendReport,
    withLock: withOutboxLock,
    getToken: options.getToken,
    isOnline: () => navigator.onLine !== false,
    now: () => Date.now(),
    release: import.meta.env.VITE_APP_RELEASE || 'dev',
    pathname: () => window.location.pathname,
    standalone: isStandalone,
  });
  active = reporter;

  const onError = (event: ErrorEvent) => {
    if (event.error !== undefined && event.error !== null) {
      reporter.report(event.error, 'window-error');
      return;
    }
    reporter.report(event.message, 'window-error', {
      context: { source: event.filename || null, line: event.lineno, column: event.colno },
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    reporter.report(event.reason, 'unhandled-rejection');
  };
  const onOnline = () => {
    void reporter.flush();
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('online', onOnline);
  void reporter.flush();

  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('online', onOnline);
    if (active === reporter) active = null;
  };
}
