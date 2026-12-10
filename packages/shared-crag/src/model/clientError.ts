/** Longest `stack` or `componentStack` kept. The client trims to it, and crag-api trims again. */
export const CLIENT_ERROR_MAX_STACK = 8192;
/** Longest `message` kept. */
export const CLIENT_ERROR_MAX_MESSAGE = 2000;
/** Longest `name` kept. */
export const CLIENT_ERROR_MAX_NAME = 200;
/** Longest `path` kept. */
export const CLIENT_ERROR_MAX_PATH = 1000;
/** Largest request body crag-api accepts, in bytes. */
export const CLIENT_ERROR_MAX_BODY_BYTES = 16 * 1024;

/** Body of `POST /api/client-errors`: one error the explorer caught. */
export interface ClientErrorReport {
  /** Where it was caught, such as `window-error`, `react-uncaught`, or `query`. */
  kind: string;
  name?: string;
  message: string;
  stack?: string;
  /** React's component stack, for render errors. */
  componentStack?: string;
  /** Page path, without query or hash. */
  path?: string;
  cragId?: string;
  /** The build's `VITE_APP_RELEASE`, so a stack matches its source maps. */
  release?: string;
  online?: boolean;
  /** Running as an installed app. */
  standalone?: boolean;
  /** `X-Request-Id` of the API response that failed, when there is one. */
  requestId?: string;
  /** When it happened, ISO 8601. A report can wait in the outbox while offline. */
  occurredAt?: string;
  /** A few small facts, such as the offline step that failed. */
  context?: Record<string, string | number | boolean | null>;
}
