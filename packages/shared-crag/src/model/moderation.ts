import type { AscentType } from './ascents';

interface ActivityItemBase {
  id: string;
  createdAt: string;
  /** The last write: `createdAt`, or the last edit. The activity is in this order. */
  updatedAt: string;
  author: ActivityUser;
  route: ActivityRouteView;
}

/** Activity items a page holds when the request names no `limit`. */
export const ACTIVITY_PAGE_SIZE = 20;

export const ACTIVITY_PAGE_MAX = 50;

/** The author of an activity item, as a superadmin sees them. */
export interface ActivityUser {
  uid: string;
  /** The public name from the user's profile, or null when there is none. */
  name: string | null;
  /** From Firebase Auth. Null when the account is gone or Auth could not be read. */
  email: string | null;
  blocked: boolean;
}

/**
 * The route an item was written on. When the route is gone, `id` is null and
 * an ascent gives the route as it was at its last save. A comment keeps no
 * copy of its route, so then `name` and `sectorName` are null too.
 */
export interface ActivityRouteView {
  id: string | null;
  name: string | null;
  sectorName: string | null;
  cragId: string;
  /** Null when the crag is gone and the item kept no copy of its name. */
  cragName: string | null;
}

export interface ActivityComment extends ActivityItemBase {
  kind: 'comment';
  comment: string;
}

export interface ActivityAscent extends ActivityItemBase {
  kind: 'ascent';
  /** Calendar day of the ascent, `YYYY-MM-DD`. */
  date: string;
  type: AscentType;
  tries?: number;
  gradeOpinion?: string;
  rating?: number;
  comment?: string;
}

export type ActivityItem = ActivityComment | ActivityAscent;

/** The author a page is filtered by, with what they wrote in all. */
export interface ActivityAuthor extends ActivityUser {
  commentCount: number;
  ascentCount: number;
  /** When a superadmin blocked the user. Absent when they are not blocked. */
  blockedAt?: string;
  /**
   * Whether Firebase Auth disables the account, so it cannot sign in. Absent
   * when Auth could not be read or the account is gone. A blocked user whose
   * account is not disabled can still sign in: blocking again retries.
   */
  accountDisabled?: boolean;
}

/**
 * `GET /api/admin/activity`: comments and ascents of every crag, the latest
 * written or edited first. With `uid`, only that author's, and `author` describes them.
 * `nextCursor` is null on the last page.
 */
export interface ActivityPage {
  items: ActivityItem[];
  nextCursor: string | null;
  author?: ActivityAuthor;
}

/** `POST /api/users/:uid/block`: what blocking the user removed. */
export interface UserBlockResult {
  uid: string;
  deletedComments: number;
  deletedAscents: number;
  /**
   * False when Firebase Auth could not disable the account. The user still
   * writes nothing, but may sign in. Blocking again retries.
   */
  accountDisabled: boolean;
}
