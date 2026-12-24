import type { Request, RequestHandler } from 'express';
import type { CragDocument, Db } from '@crag-to-all/shared-firebase';
import { currentRequestContext, logError, logWarn } from '../log/logger';
import { isAccountDeleted, isUserBlocked } from '../store';
import type { AuthCaller, IdTokenVerifier } from '../types';
import { accountDeleted, asyncHandler, blocked, emailNotVerified, forbidden, unauthorized } from './errors';
import { parseCragId } from './validate';

/** Firebase Auth codes for a token the client must replace: expired, revoked, or of a disabled or deleted account. */
const CLIENT_TOKEN_CODES: ReadonlySet<string> = new Set([
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/user-disabled',
  'auth/user-not-found',
]);
const MALFORMED_TOKEN_CODE = 'auth/argument-error';
/** A token for another Firebase project. Every token fails this way when crag-api names the wrong project. */
const WRONG_PROJECT = /incorrect "(aud|iss)"/;

/**
 * True when the client sent a bad token. False when crag-api could not check
 * it, as when Google's public keys do not download or the project is wrong:
 * then every write fails, so it must reach Error Reporting. Firebase gives a
 * failed key download the same code as a malformed token, but only the
 * messages about the token itself name the ID token.
 */
function isClientTokenError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (typeof code !== 'string' || typeof message !== 'string') return false;
  if (CLIENT_TOKEN_CODES.has(code)) return true;
  return code === MALFORMED_TOKEN_CODE && message.includes('ID token') && !WRONG_PROJECT.test(message);
}

function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, extra] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token || extra !== undefined) {
    return null;
  }
  return token;
}

export function loadedCrag(req: Request): CragDocument {
  if (!req.crag) {
    throw unauthorized();
  }
  return req.crag;
}

export function loadedCaller(req: Request): AuthCaller {
  if (!req.caller) {
    throw unauthorized();
  }
  return req.caller;
}

/**
 * Sets `req.caller` from a bearer token.
 * When `allowAnonymous` is true, a missing Authorization header continues with no caller.
 * A token whose email is not verified is refused with `email_not_verified`,
 * on every route, so no role or claim counts before the user verifies.
 */
export function bearerAuth(auth: IdTokenVerifier | undefined, allowAnonymous: boolean): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const header = req.get('authorization');
    if (allowAnonymous && header === undefined) {
      next();
      return;
    }
    const token = readBearerToken(header);
    if (!token) {
      throw unauthorized();
    }
    if (!auth) {
      logError('Rejected a request because no ID token verifier is configured');
      throw unauthorized();
    }
    let caller: AuthCaller;
    try {
      caller = await auth.verifyIdToken(token);
    } catch (error) {
      // The logged error carries Firebase's code, such as `auth/id-token-expired`.
      if (isClientTokenError(error)) {
        logWarn('Rejected a request because the ID token could not be verified', {}, error);
      } else {
        logError('Could not verify an ID token', {}, error);
      }
      throw unauthorized();
    }
    const context = currentRequestContext();
    if (context) context.uid = caller.uid;
    if (!caller.emailVerified) {
      throw emailNotVerified();
    }
    req.caller = caller;
    next();
  });
}

/**
 * The caller of a bearer token, or null. A missing, malformed, or rejected
 * token is anonymous, never an error: for routes anyone may call, such as
 * client error reports.
 */
export async function readOptionalCaller(
  auth: IdTokenVerifier | undefined,
  header: string | undefined,
): Promise<AuthCaller | null> {
  const token = readBearerToken(header);
  if (!token || !auth) return null;
  try {
    return await auth.verifyIdToken(token);
  } catch {
    return null;
  }
}

/** Sets `req.crag` once `requireCrag` allows this caller. */
export function requireCragAccess(
  db: Db,
  requireCrag: (db: Db, cragId: string, caller: AuthCaller) => Promise<CragDocument>,
): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const caller = loadedCaller(req);
    const cragId = parseCragId(req.params.cragId);
    req.crag = await requireCrag(db, cragId, caller);
    next();
  });
}

/**
 * Refuses a user a superadmin blocked with 403 `blocked`, at once: a
 * disabled Firebase account keeps a valid ID token for up to an hour. So does
 * a deleted one, which is refused with 403 `account_deleted`. Put it
 * after `bearerAuth` on every route that writes. Only a delete of the caller's
 * own comment or ascent goes without it, so those routes check the block
 * themselves when the post is someone else's.
 */
export function requireNotBlocked(db: Db): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const { uid } = loadedCaller(req);
    const [userBlocked, deleted] = await Promise.all([isUserBlocked(db, uid), isAccountDeleted(db, uid)]);
    if (userBlocked) throw blocked();
    if (deleted) throw accountDeleted();
    next();
  });
}

/** Creating a crag is superadmin-only. An owner or admin of another crag is not enough. */
export function requireSuperadmin(): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    if (!loadedCaller(req).superadmin) {
      throw forbidden();
    }
    next();
  });
}
