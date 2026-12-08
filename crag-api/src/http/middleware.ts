import type { Request, RequestHandler } from 'express';
import type { Db } from '@crag-to-all/shared-firebase';
import type { AuthCaller, CragDocument, IdTokenVerifier } from '../types';
import { asyncHandler, forbidden, unauthorized } from './errors';
import { parseCragId } from './validate';

function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, extra] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token || extra !== undefined) {
    return null;
  }
  return token;
}

export function loadedCrag(req: Request): CragDocument {
  if (!req.writableCrag) {
    throw unauthorized();
  }
  return req.writableCrag;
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
      console.error('Rejected a request because no ID token verifier is configured');
      throw unauthorized();
    }
    try {
      req.caller = await auth.verifyIdToken(token);
    } catch (error) {
      console.error('Rejected a request because the ID token could not be verified:', error);
      throw unauthorized();
    }
    next();
  });
}

/** Sets `req.writableCrag` once `requireCrag` allows this caller. */
export function requireCragAccess(
  db: Db,
  requireCrag: (db: Db, cragId: string, caller: AuthCaller) => Promise<CragDocument>,
): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const caller = loadedCaller(req);
    const cragId = parseCragId(req.params.cragId);
    req.writableCrag = await requireCrag(db, cragId, caller);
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
