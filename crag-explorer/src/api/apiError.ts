/** crag-api gives each request an id in this header. Its log lines carry the same id. */
export const REQUEST_ID_HEADER = 'X-Request-Id';

/** crag-api's `error` code for a write whose `version` is no longer the stored one. */
export const VERSION_CONFLICT_CODE = 'version_conflict';

/**
 * The API answered with an error status. The error reporter skips the ones
 * with a request id: crag-api has already logged those requests.
 */
export class ApiError extends Error {
  readonly status: number;
  /** Find the request's log lines with it. Null when the response had none. */
  readonly requestId: string | null;
  /** The body's `error` code, such as `version_conflict`. Null when it had none. */
  readonly code: string | null;

  constructor(message: string, status: number, requestId: string | null = null, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.requestId = requestId;
    this.code = code;
  }
}

/** The response's request id, or null. A test double may have no headers. */
export function readRequestId(response: Pick<Response, 'headers'>): string | null {
  return response.headers?.get?.(REQUEST_ID_HEADER) ?? null;
}

/** Someone else saved the same crag or sector since this save's version. */
export function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiError && error.code === VERSION_CONFLICT_CODE;
}
