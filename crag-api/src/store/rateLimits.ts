import type { Db } from '@crag-to-all/shared-firebase';
import { rateLimitsCol } from './collections';

/** Writes counted in one fixed window, this one included. */
export interface WindowCount {
  count: number;
  /** When the window ends, in ms since the epoch. */
  resetAt: number;
}

/**
 * Adds one to the counter of the fixed window that `nowMs` falls in, and
 * returns the new count. Atomic, so writes that arrive at once on any
 * instance each get their own count: the server retries an upsert that loses
 * the race on `_id`.
 */
export async function incrementWindow(
  db: Db,
  key: string,
  windowMs: number,
  nowMs: number,
): Promise<WindowCount> {
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  const resetAt = windowStart + windowMs;
  const counter = await rateLimitsCol(db).findOneAndUpdate(
    { _id: `${key}:${windowMs}:${windowStart}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(resetAt) } },
    { upsert: true, returnDocument: 'after' },
  );
  return { count: counter?.count ?? 1, resetAt };
}
