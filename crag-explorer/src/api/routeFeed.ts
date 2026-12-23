import {
  ASCENT_TYPES,
  ROUTE_FEED_PAGE_SIZE,
  type AscentType,
  type RouteCommentView,
  type RouteCommentWrite,
  type RouteFeedFilter,
  type RouteFeedItem,
  type RouteFeedPage,
} from '@crag-to-all/shared-crag';
import { apiFetch, readApiError } from './client';

const UNEXPECTED_MESSAGE = 'The route feed returned an unexpected response';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAuthor(value: unknown): boolean {
  return isRecord(value)
    && typeof value.uid === 'string'
    && (value.name === null || typeof value.name === 'string');
}

/** Fields both kinds of item have. */
function isFeedEntry(value: unknown): value is Record<string, unknown> {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.createdAt === 'string'
    && isAuthor(value.author);
}

function isComment(value: unknown): boolean {
  return isFeedEntry(value) && typeof value.routeId === 'string' && typeof value.comment === 'string';
}

function isAscent(value: Record<string, unknown>): boolean {
  return typeof value.date === 'string'
    && ASCENT_TYPES.includes(value.type as AscentType)
    && (value.comment === undefined || typeof value.comment === 'string');
}

/** Checks the fields the explorer reads. The rest are typed by shared-crag. */
function readFeedItem(value: unknown): RouteFeedItem {
  if (isFeedEntry(value)) {
    if (value.kind === 'comment' && isComment(value)) return value as unknown as RouteFeedItem;
    if (value.kind === 'ascent' && isAscent(value)) return value as unknown as RouteFeedItem;
  }
  throw new Error(UNEXPECTED_MESSAGE);
}

function readComment(value: unknown): RouteCommentView {
  if (isComment(value)) return value as RouteCommentView;
  throw new Error(UNEXPECTED_MESSAGE);
}

function commentInit(method: 'POST' | 'PUT', comment: string): RequestInit {
  const write: RouteCommentWrite = { comment };
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(write),
  };
}

/** One page of a route's comments and ascents, newest day first. Null `cursor` is the first page. */
export async function getRouteFeed(
  routeId: string,
  filter: RouteFeedFilter,
  cursor: string | null,
  init: RequestInit = {},
): Promise<RouteFeedPage> {
  const params = new URLSearchParams({ filter, limit: String(ROUTE_FEED_PAGE_SIZE) });
  if (cursor) params.set('cursor', cursor);
  const response = await apiFetch(`/api/routes/${encodeURIComponent(routeId)}/feed?${params}`, init);
  if (!response.ok) {
    throw await readApiError(response, `Failed to load the route's comments and ascents (${response.status})`);
  }
  const body: unknown = await response.json();
  if (
    !isRecord(body)
    || !Array.isArray(body.items)
    || !(body.nextCursor === null || typeof body.nextCursor === 'string')
  ) {
    throw new Error(UNEXPECTED_MESSAGE);
  }
  return { items: body.items.map(readFeedItem), nextCursor: body.nextCursor };
}

export async function createRouteComment(routeId: string, comment: string): Promise<RouteCommentView> {
  const response = await apiFetch(
    `/api/routes/${encodeURIComponent(routeId)}/comments`,
    commentInit('POST', comment),
  );
  if (!response.ok) {
    throw await readApiError(response, `Failed to post the comment (${response.status})`);
  }
  return readComment(await response.json());
}

export async function updateRouteComment(commentId: string, comment: string): Promise<RouteCommentView> {
  const response = await apiFetch(
    `/api/comments/${encodeURIComponent(commentId)}`,
    commentInit('PUT', comment),
  );
  if (!response.ok) {
    throw await readApiError(response, `Failed to save the comment (${response.status})`);
  }
  return readComment(await response.json());
}

export async function deleteRouteComment(commentId: string): Promise<void> {
  const response = await apiFetch(`/api/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE' });
  if (!response.ok) {
    throw await readApiError(response, `Failed to delete the comment (${response.status})`);
  }
}
