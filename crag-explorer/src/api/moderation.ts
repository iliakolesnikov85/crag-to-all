import {
  ACTIVITY_PAGE_SIZE,
  ASCENT_TYPES,
  type ActivityItem,
  type ActivityPage,
  type AscentType,
  type UserBlockResult,
} from '@crag-to-all/shared-crag';
import { localDayBound } from '../utils/common/formatDate';
import { apiFetch, readApiError } from './client';

const UNEXPECTED_MESSAGE = 'The activity returned an unexpected response';
/** The server's limits. A longer value is dropped here, not sent to fail. */
const MAX_UID_LENGTH = 128;
const MAX_EMAIL_LENGTH = 320;

function readParam(params: URLSearchParams, key: string, maxLength: number): string | undefined {
  const value = params.get(key)?.trim();
  return value && value.length <= maxLength ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isUser(value: unknown): value is Record<string, unknown> {
  return isRecord(value)
    && typeof value.uid === 'string'
    && isNullableString(value.name)
    && isNullableString(value.email)
    && typeof value.blocked === 'boolean';
}

function isRoute(value: unknown): boolean {
  return isRecord(value)
    && isNullableString(value.id)
    && isNullableString(value.name)
    && isNullableString(value.sectorName)
    && typeof value.cragId === 'string'
    && isNullableString(value.cragName);
}

/** Checks the fields the explorer reads. The rest are typed by shared-crag. */
function readItem(value: unknown): ActivityItem {
  if (
    isRecord(value)
    && typeof value.id === 'string'
    && typeof value.createdAt === 'string'
    && typeof value.updatedAt === 'string'
    && isUser(value.author)
    && isRoute(value.route)
  ) {
    if (value.kind === 'comment' && typeof value.comment === 'string') return value as unknown as ActivityItem;
    if (
      value.kind === 'ascent'
      && typeof value.date === 'string'
      && ASCENT_TYPES.includes(value.type as AscentType)
      && (value.comment === undefined || typeof value.comment === 'string')
    ) {
      return value as unknown as ActivityItem;
    }
  }
  throw new Error(UNEXPECTED_MESSAGE);
}

function readPage(value: unknown): ActivityPage {
  if (!isRecord(value) || !Array.isArray(value.items) || !isNullableString(value.nextCursor)) {
    throw new Error(UNEXPECTED_MESSAGE);
  }
  const { author } = value;
  const validAuthor = author === undefined || (
    isUser(author)
    && typeof author.commentCount === 'number'
    && typeof author.ascentCount === 'number'
    && (author.accountDisabled === undefined || typeof author.accountDisabled === 'boolean')
  );
  if (!validAuthor) throw new Error(UNEXPECTED_MESSAGE);
  return value as unknown as ActivityPage;
}

function userBlockPath(uid: string): string {
  return `/api/users/${encodeURIComponent(uid)}/block`;
}

/** What the Activity page lists. With no field, every author on every day. */
export interface ActivityFilters {
  /** One author, by uid. */
  uid?: string;
  /** One author, by their whole email, in any case. Not with `uid`. */
  email?: string;
  /** What was written on this local day, `YYYY-MM-DD`. */
  day?: string;
}

/**
 * The filters in a URL's search. An author by uid wins over one by email,
 * and a value that is too long or a day that is not one is dropped.
 */
export function readActivityFilters(params: URLSearchParams): ActivityFilters {
  const filters: ActivityFilters = {};
  const uid = readParam(params, 'uid', MAX_UID_LENGTH);
  const email = readParam(params, 'email', MAX_EMAIL_LENGTH);
  const day = params.get('day')?.trim();
  if (uid) {
    filters.uid = uid;
  } else if (email) {
    filters.email = email;
  }
  if (day && localDayBound(day, 'start')) filters.day = day;
  return filters;
}

/** The URL search parameters for `filters`, in a fixed order. */
export function activityFiltersToSearch(filters: ActivityFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.uid) {
    params.set('uid', filters.uid);
  } else if (filters.email) {
    params.set('email', filters.email);
  }
  if (filters.day) params.set('day', filters.day);
  return params;
}

/**
 * One page of the comments and ascents the filters keep, the latest written
 * first. The day goes to the server as the bounds of the local day. Null
 * `cursor` is the first page.
 */
export async function listActivity(
  filters: ActivityFilters,
  cursor: string | null,
  init: RequestInit = {},
): Promise<ActivityPage> {
  const params = new URLSearchParams({ limit: String(ACTIVITY_PAGE_SIZE) });
  if (filters.uid) {
    params.set('uid', filters.uid);
  } else if (filters.email) {
    params.set('email', filters.email);
  }
  const from = filters.day ? localDayBound(filters.day, 'start') : null;
  const to = filters.day ? localDayBound(filters.day, 'end') : null;
  if (from && to) {
    params.set('from', from);
    params.set('to', to);
  }
  if (cursor) params.set('cursor', cursor);
  const response = await apiFetch(`/api/admin/activity?${params}`, init);
  if (!response.ok) {
    throw await readApiError(response, `Failed to load the activity (${response.status})`);
  }
  const page = readPage(await response.json());
  return { ...page, items: page.items.map(readItem) };
}

/** Blocks the user, deletes everything they wrote, and disables their account. */
export async function blockUser(uid: string): Promise<UserBlockResult> {
  const response = await apiFetch(userBlockPath(uid), { method: 'POST' });
  if (!response.ok) {
    throw await readApiError(response, `Failed to block the user (${response.status})`);
  }
  const body: unknown = await response.json();
  if (
    !isRecord(body)
    || typeof body.deletedComments !== 'number'
    || typeof body.deletedAscents !== 'number'
    || typeof body.accountDisabled !== 'boolean'
  ) {
    throw new Error('Blocking returned an unexpected response');
  }
  return body as unknown as UserBlockResult;
}

/** Enables the account again. What the block deleted stays deleted. */
export async function unblockUser(uid: string): Promise<void> {
  const response = await apiFetch(userBlockPath(uid), { method: 'DELETE' });
  if (!response.ok) {
    throw await readApiError(response, `Failed to unblock the user (${response.status})`);
  }
}
