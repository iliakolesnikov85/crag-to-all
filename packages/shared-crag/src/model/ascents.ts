import type { RouteType } from './types';

/** How a route was climbed. */
export const ASCENT_TYPES = ['onsight', 'flash', 'redpoint'] as const;

/** Stars, as on a route: whole stars from 0 to 3. */
export const ASCENT_RATING_MAX = 3;

/** A redpoint took at least two tries. One try is an onsight or a flash. */
export const ASCENT_TRIES_MIN = 2;

export const ASCENT_TRIES_MAX = 9999;

export const ASCENT_COMMENT_MAX_LENGTH = 2000;

export const ROUTE_COMMENT_MAX_LENGTH = 2000;

/**
 * What a route's feed shows. `comments`: route comments, and ascents with a
 * comment or with a grade the climber gave.
 * `all`: route comments and every ascent.
 */
export const ROUTE_FEED_FILTERS = ['comments', 'all'] as const;

/** Feed items a page holds when the request names no `limit`. */
export const ROUTE_FEED_PAGE_SIZE = 20;

export const ROUTE_FEED_PAGE_MAX = 50;

export type AscentType = (typeof ASCENT_TYPES)[number];

export type RouteFeedFilter = (typeof ROUTE_FEED_FILTERS)[number];

/** Body of an ascent create or replace. */
export interface AscentWrite {
  /** Calendar day of the ascent, `YYYY-MM-DD`. */
  date: string;
  type: AscentType;
  /** Redpoint only. */
  tries?: number;
  /**
   * The grade the climber felt, which may be the route's grade. Omitted, or
   * `?`, the climber gave none and the ascent stores none.
   */
  gradeOpinion?: string;
  rating?: number;
  comment?: string;
}

/**
 * The route of an ascent, as it is now. When the route is gone and no route
 * of its crag has its upstream id, `id` and `sectorId` are null and the other
 * fields are what the route was at the ascent's last save.
 */
export interface AscentRouteView {
  id: string | null;
  name: string;
  grade: string;
  type?: RouteType;
  sectorId: string | null;
  sectorName: string;
  cragId: string;
  cragName: string;
  /**
   * The first topo the route is drawn on (`RouteImage.imageFile`), for a
   * thumbnail. Only on a route that is there now and has a topo.
   */
  topoImageFile?: string;
}

export interface AscentView {
  id: string;
  date: string;
  type: AscentType;
  tries?: number;
  /** The grade the climber felt. Absent when they gave none. */
  gradeOpinion?: string;
  rating?: number;
  comment?: string;
  createdAt: string;
  updatedAt: string;
  route: AscentRouteView;
}

/** `GET /api/me/ascents`: every ascent of the caller, newest day first. */
export interface MyAscents {
  ascents: AscentView[];
}

/** Body of a route comment create or edit. */
export interface RouteCommentWrite {
  comment: string;
}

export interface RouteCommentView {
  id: string;
  routeId: string;
  comment: string;
  createdAt: string;
  updatedAt: string;
  /** `name` is the Auth display name now, or null when there is none. */
  author: { uid: string; name: string | null };
}

/** `GET /api/routes/:routeId/comments`: newest first. */
export interface RouteCommentList {
  comments: RouteCommentView[];
}

/** `name` is the author's public name now, or null when there is none. */
export interface RouteFeedAuthor {
  uid: string;
  name: string | null;
}

export interface RouteFeedComment extends RouteCommentView {
  kind: 'comment';
}

/** Anyone who can read the route reads its ascents here. */
export interface RouteFeedAscent {
  kind: 'ascent';
  id: string;
  /** Calendar day of the ascent, `YYYY-MM-DD`. */
  date: string;
  type: AscentType;
  tries?: number;
  /** The grade the climber felt. Absent when they gave none. */
  gradeOpinion?: string;
  rating?: number;
  comment?: string;
  createdAt: string;
  updatedAt: string;
  author: RouteFeedAuthor;
}

export type RouteFeedItem = RouteFeedComment | RouteFeedAscent;

/**
 * `GET /api/routes/:routeId/feed`: newest day first, where an ascent's day is
 * the day of the climb and a comment's the UTC day it was written. Items of
 * one day, the latest saved first. `nextCursor` is null on the last page.
 */
export interface RouteFeedPage {
  items: RouteFeedItem[];
  nextCursor: string | null;
}

/**
 * The ascent types a route allows. A boulder is never onsighted: its moves
 * are seen from the ground. A route without a type allows every type.
 */
export function ascentTypesFor(routeType: RouteType | undefined): AscentType[] {
  return ASCENT_TYPES.filter((type) => type !== 'onsight' || routeType !== 'Boulder');
}
