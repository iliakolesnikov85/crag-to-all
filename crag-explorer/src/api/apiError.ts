/** crag-api gives each request an id in this header. Its log lines carry the same id. */
export const REQUEST_ID_HEADER = 'X-Request-Id';

/**
 * The API answered with an error status. The error reporter skips the ones
 * with a request id: crag-api has already logged those requests.
 */
export class ApiError extends Error {
  readonly status: number;
  /** Find the request's log lines with it. Null when the response had none. */
  readonly requestId: string | null;

  constructor(message: string, status: number, requestId: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.requestId = requestId;
  }
}

/** The response's request id, or null. A test double may have no headers. */
export function readRequestId(response: Pick<Response, 'headers'>): string | null {
  return response.headers?.get?.(REQUEST_ID_HEADER) ?? null;
}
