import {
  AUDIT_ACTIONS,
  AUDIT_SUB_ACTIONS,
  CRAG_ID_MAX_LENGTH,
  type AuditAction,
  type AuditEntryView,
  type AuditPage,
  type AuditSubAction,
  type AuditSubChange,
} from '@crag-to-all/shared-crag';
import { apiFetch, readApiError } from './client';

const AUDIT_PATH = '/api/audit';
const UNEXPECTED_RESPONSE = 'Audit log returned an unexpected response';
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
/** The server's limits for a filter value. A longer one is dropped here, not sent to fail. */
const MAX_FILTER_LENGTH = 500;
const MAX_FILTER_LENGTHS: Readonly<Partial<Record<AuditFilterKey, number>>> = {
  cragId: CRAG_ID_MAX_LENGTH,
  uid: 128,
  email: 320,
  routeId: 128,
};
const ACTOR_TYPES = new Set(['user', 'system']);
const TARGET_TYPES = new Set(['crag', 'sector', 'member', 'image', 'ascent', 'comment']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === 'string' && (AUDIT_ACTIONS as readonly string[]).includes(value);
}

function isAuditSubAction(value: unknown): value is AuditSubAction {
  return typeof value === 'string' && (AUDIT_SUB_ACTIONS as readonly string[]).includes(value);
}

function isSubChange(value: unknown): value is AuditSubChange {
  return isRecord(value)
    && isAuditSubAction(value.action)
    && typeof value.id === 'string'
    && (value.label === undefined || typeof value.label === 'string');
}

/** Midnight that starts or the last millisecond that ends a local day, as an ISO date-time. */
function localDayBound(value: string, edge: 'start' | 'end'): string | null {
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = edge === 'start'
    ? new Date(year, month, day)
    : new Date(new Date(year, month, day + 1).getTime() - 1);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readEntry(value: unknown): AuditEntryView {
  if (!isRecord(value)) throw new Error(UNEXPECTED_RESPONSE);
  const { id, ts, action, actor, target, actorAccount, subChanges } = value;
  const validActor = isRecord(actor) && typeof actor.type === 'string' && ACTOR_TYPES.has(actor.type);
  const validTarget = isRecord(target)
    && typeof target.type === 'string'
    && TARGET_TYPES.has(target.type)
    && typeof target.id === 'string';
  if (
    typeof id !== 'string'
    || typeof ts !== 'string'
    || !isAuditAction(action)
    || !validActor
    || !validTarget
    || !(actorAccount === null || isRecord(actorAccount))
    || !(subChanges === undefined || Array.isArray(subChanges))
  ) {
    throw new Error(UNEXPECTED_RESPONSE);
  }
  const entry = value as unknown as AuditEntryView;
  if (!Array.isArray(subChanges)) return entry;
  // A sub-change of a kind this build does not know yet is left out, not an error.
  const known = subChanges.filter(isSubChange);
  const rest = { ...entry };
  delete rest.subChanges;
  return known.length > 0 ? { ...rest, subChanges: known } : rest;
}

function readAuditPage(value: unknown): AuditPage {
  if (!isRecord(value) || !Array.isArray(value.entries)) throw new Error(UNEXPECTED_RESPONSE);
  const { nextCursor } = value;
  if (nextCursor !== null && typeof nextCursor !== 'string') throw new Error(UNEXPECTED_RESPONSE);
  return { entries: value.entries.map(readEntry), nextCursor };
}

/** URL search parameter names, the same as the API's. */
export const AUDIT_FILTER_KEYS = [
  'cragId',
  'uid',
  'email',
  'action',
  'subAction',
  'routeId',
  'targetId',
  'from',
  'to',
] as const;

export const AUDIT_PAGE_SIZES = [25, 50, 100] as const;

export type AuditFilterKey = (typeof AUDIT_FILTER_KEYS)[number];

/** Every filter is optional. `from` and `to` are local dates, `YYYY-MM-DD`, both inclusive. */
export interface AuditFilters {
  cragId?: string;
  uid?: string;
  email?: string;
  action?: AuditAction;
  /** Entries with a route sub-change of this kind, under any action. */
  subAction?: AuditSubAction;
  /** Entries that added, edited, or removed this route. */
  routeId?: string;
  targetId?: string;
  from?: string;
  to?: string;
}

/**
 * Filters from the page URL. A value the API would reject, such as an unknown
 * action or a malformed date, is dropped, so an old or hand-edited link still
 * opens the log. A sub-action wins over an action: the Action select shows
 * one of them, and a hidden second one would narrow the list unseen.
 */
export function readAuditFilters(params: URLSearchParams): AuditFilters {
  const filters: AuditFilters = {};
  for (const key of AUDIT_FILTER_KEYS) {
    const value = params.get(key)?.trim();
    if (!value || value.length > (MAX_FILTER_LENGTHS[key] ?? MAX_FILTER_LENGTH)) continue;
    if (key === 'action') {
      if (isAuditAction(value)) filters.action = value;
    } else if (key === 'subAction') {
      if (isAuditSubAction(value)) filters.subAction = value;
    } else if (key === 'from' || key === 'to') {
      if (localDayBound(value, 'start')) filters[key] = value;
    } else {
      filters[key] = value;
    }
  }
  if (filters.subAction) delete filters.action;
  return filters;
}

/** The URL search parameters for `filters`, in a fixed order. */
export function auditFiltersToSearch(filters: AuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of AUDIT_FILTER_KEYS) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  return params;
}

/**
 * The API query string. A local date becomes the start or the end of that
 * day in the browser's time zone, since the API reads a date alone as a UTC day.
 */
export function auditQueryString(filters: AuditFilters, cursor: string | null, limit: number): string {
  const params = new URLSearchParams();
  for (const key of AUDIT_FILTER_KEYS) {
    const value = filters[key];
    if (!value) continue;
    if (key === 'from' || key === 'to') {
      const bound = localDayBound(value, key === 'from' ? 'start' : 'end');
      if (bound) params.set(key, bound);
    } else {
      params.set(key, value);
    }
  }
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  return params.toString();
}

/** One page of the audit log, newest first. Pass `nextCursor` back as `cursor` for the next, older page. */
export async function listAuditEntries(
  filters: AuditFilters,
  cursor: string | null,
  limit: number,
  init: RequestInit = {},
): Promise<AuditPage> {
  const response = await apiFetch(`${AUDIT_PATH}?${auditQueryString(filters, cursor, limit)}`, init);
  if (!response.ok) {
    throw await readApiError(response, `Failed to load the audit log (${response.status})`);
  }
  return readAuditPage(await response.json());
}
