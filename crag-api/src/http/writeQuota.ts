import type { Db } from '@crag-to-all/shared-firebase';
import type { RequestHandler } from 'express';
import { incrementWindow } from '../store';
import { asyncHandler, rateLimited } from './errors';
import { loadedCaller } from './middleware';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Enough for a climber who writes up a whole trip, or moves a logbook from
 * another site, and far below what a script would send.
 */
const DEFAULT_QUOTAS: WriteQuotas = {
  'comment.create': [{ windowMs: HOUR_MS, max: 30 }, { windowMs: DAY_MS, max: 100 }],
  'ascent.create': [{ windowMs: HOUR_MS, max: 60 }, { windowMs: DAY_MS, max: 300 }],
  // Each name change also goes to Firebase Auth.
  'profile.update': [{ windowMs: HOUR_MS, max: 10 }],
};

/** What the 429 message says is too many. */
const QUOTA_NOUNS: Record<QuotaAction, string> = {
  'comment.create': 'comments',
  'ascent.create': 'ascents',
  'profile.update': 'name changes',
};

/** "in 7 minutes", or in hours from two hours up. */
function waitText(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 120) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  return `in ${Math.ceil(minutes / 60)} hours`;
}

export type QuotaAction = 'comment.create' | 'ascent.create' | 'profile.update';

/** At most `max` writes in each fixed window of `windowMs`. */
export interface QuotaWindow {
  windowMs: number;
  max: number;
}

export type WriteQuotas = Record<QuotaAction, readonly QuotaWindow[]>;

export interface WriteQuotaOptions {
  /** Replaces the default windows of the actions it names. */
  quotas?: Partial<WriteQuotas>;
  now?: () => number;
}

/** The guard for one kind of write. Put it after the route's `bearerAuth`. */
export type WriteQuota = (action: QuotaAction) => RequestHandler;

/**
 * Limits how many writes of one kind each user makes. Every attempt counts,
 * also one the route then refuses. A superadmin has no limit. Counters live
 * in Mongo, so every instance shares them. Past a limit the request gets 429
 * `rate_limited` with `Retry-After`, and nothing is written.
 */
export function createWriteQuota(db: Db, options: WriteQuotaOptions = {}): WriteQuota {
  const quotas: WriteQuotas = { ...DEFAULT_QUOTAS, ...options.quotas };
  const now = options.now ?? Date.now;
  return (action) => asyncHandler(async (req, res, next) => {
    const caller = loadedCaller(req);
    if (caller.superadmin) {
      next();
      return;
    }
    for (const window of quotas[action]) {
      const time = now();
      const { count, resetAt } = await incrementWindow(db, `${action}:${caller.uid}`, window.windowMs, time);
      if (count > window.max) {
        const retryAfter = Math.max(1, Math.ceil((resetAt - time) / 1000));
        res.setHeader('Retry-After', String(retryAfter));
        throw rateLimited(`Too many ${QUOTA_NOUNS[action]}. Try again ${waitText(retryAfter)}.`, retryAfter);
      }
    }
    next();
  });
}
