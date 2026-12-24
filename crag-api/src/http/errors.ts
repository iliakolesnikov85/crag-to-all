import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { currentRequestContext, logError } from '../log/logger';

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

interface ExposedClientError {
  status: number;
  code: string;
  message: string;
}

/** body-parser's error for a body over the route's limit. */
function isPayloadTooLarge(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { type?: unknown }).type === 'entity.too.large'
  );
}

/**
 * The router's error for a path parameter that is not valid percent-encoding,
 * such as `/api/crags/%E0%A4%A`. It has status 400 but no `expose`.
 */
function isBadPathEncoding(err: unknown): boolean {
  return err instanceof URIError && (err as { status?: unknown }).status === 400;
}

/** Answers with `payload`. A 5xx body also names the request, so a report can quote it. */
function sendError(res: Response, status: number, payload: Record<string, unknown>): void {
  if (typeof payload.error === 'string') res.locals.errorCode = payload.error;
  const requestId = currentRequestContext()?.requestId;
  res.status(status).json(status >= 500 && requestId ? { ...payload, requestId } : payload);
}

/**
 * An http-errors 4xx marked safe to show, such as body-parser's for an
 * unsupported charset or encoding (415) or an aborted body (400). Its `type`,
 * such as `charset.unsupported`, becomes the code `charset_unsupported`.
 */
function readExposedClientError(err: unknown): ExposedClientError | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { status, statusCode, expose, type, message } = err as Record<string, unknown>;
  const code = typeof status === 'number' ? status : statusCode;
  if (expose !== true || typeof code !== 'number' || !Number.isInteger(code)) return undefined;
  if (code < 400 || code > 499) return undefined;
  return {
    status: code,
    code: typeof type === 'string' && type ? type.replace(/\W+/g, '_') : 'invalid_request',
    message: typeof message === 'string' ? message : `HTTP ${code}`,
  };
}

function isMulterError(
  err: unknown,
): err is { name: 'MulterError'; code: string; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'MulterError' &&
    typeof (err as { code?: unknown }).code === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

export class HttpError extends Error {
  readonly status: number;
  readonly payload: Record<string, unknown>;

  constructor(status: number, payload: Record<string, unknown>) {
    const message =
      typeof payload.message === 'string' ? payload.message : `HTTP ${status}`;
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.payload = payload;
  }
}

export function badRequest(message: string): HttpError {
  return new HttpError(400, { error: 'invalid_request', message });
}

export function unauthorized(): HttpError {
  return new HttpError(401, { error: 'unauthorized' });
}

export function forbidden(): HttpError {
  return new HttpError(403, { error: 'forbidden' });
}

/** A valid ID token of an account whose email is not verified yet. */
export function emailNotVerified(): HttpError {
  return new HttpError(403, {
    error: 'email_not_verified',
    message: 'Verify your email address to use this account',
  });
}

/** The account was blocked by a superadmin: it writes nothing. */
export function blocked(): HttpError {
  return new HttpError(403, { error: 'blocked', message: 'This account is blocked' });
}

/** The user deleted the account, but still holds a valid ID token. */
export function accountDeleted(): HttpError {
  return new HttpError(403, { error: 'account_deleted', message: 'This account was deleted' });
}

/** Too many writes of one kind. `retryAfterSeconds` goes in the `Retry-After` header. */
export function rateLimited(message: string, retryAfterSeconds: number): HttpError {
  return new HttpError(429, { error: 'rate_limited', message, retryAfterSeconds });
}

export function notFound(entity: string): HttpError {
  return new HttpError(404, { error: 'not_found', message: `${entity} not found` });
}

export function versionConflict(currentVersion: number): HttpError {
  return new HttpError(409, { error: 'version_conflict', currentVersion });
}

export function alreadyExists(message: string): HttpError {
  return new HttpError(409, { error: 'already_exists', message });
}

export function conflict(message: string): HttpError {
  return new HttpError(409, { error: 'conflict', message });
}

export function readOnly(message: string): HttpError {
  return new HttpError(403, { error: 'read_only', message });
}

export function storageUnavailable(message = 'Image storage is not configured'): HttpError {
  return new HttpError(503, { error: 'storage_unavailable', message });
}

export function storageFailed(message = 'Could not upload image to Storage'): HttpError {
  return new HttpError(502, { error: 'storage_failed', message });
}

export function accountsUnavailable(
  message = 'Account lookup is not configured',
): HttpError {
  return new HttpError(503, { error: 'accounts_unavailable', message });
}

export function accountsFailed(message = 'Could not read accounts'): HttpError {
  return new HttpError(502, { error: 'accounts_failed', message });
}

export function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 11000
  );
}

/** The first field of the unique index that a duplicate key error broke, such as `externalId`. */
export function duplicateKeyField(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('keyPattern' in error)) return undefined;
  const pattern = (error as { keyPattern?: unknown }).keyPattern;
  if (typeof pattern !== 'object' || pattern === null) return undefined;
  return Object.keys(pattern)[0];
}

export function asyncHandler(fn: AsyncHandler): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof HttpError) {
    sendError(res, err.status, err.payload);
    return;
  }
  if (isMulterError(err)) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      sendError(res, 413, {
        error: 'payload_too_large',
        message: 'Image must be at most 10MB',
      });
      return;
    }
    sendError(res, 400, { error: 'invalid_request', message: err.message });
    return;
  }
  if (isPayloadTooLarge(err)) {
    sendError(res, 413, { error: 'payload_too_large', message: 'Request body is too large' });
    return;
  }
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const path = issue?.path.join('.') ?? '';
    const detail = issue?.message ?? 'Invalid request';
    sendError(res, 400, {
      error: 'invalid_request',
      message: path ? `${path}: ${detail}` : detail,
    });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    sendError(res, 400, { error: 'invalid_json', message: 'Request body is not valid JSON' });
    return;
  }
  if (isBadPathEncoding(err)) {
    sendError(res, 400, { error: 'invalid_request', message: 'Request path is not valid' });
    return;
  }
  if (isDuplicateKeyError(err)) {
    sendError(res, 409, {
      error: 'already_exists',
      message: 'A document with that id already exists',
    });
    return;
  }
  // After the cases above, which give some of these errors a clearer answer.
  // The request line logs the code as a warning.
  const clientError = readExposedClientError(err);
  if (clientError) {
    sendError(res, clientError.status, { error: clientError.code, message: clientError.message });
    return;
  }
  logError('Unhandled API error', {}, err);
  sendError(res, 500, { error: 'internal_error' });
}
