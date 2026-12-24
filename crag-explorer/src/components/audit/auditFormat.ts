import {
  AUDIT_ACTIONS,
  AUDIT_SUB_ACTIONS,
  type AuditAction,
  type AuditChange,
  type AuditEntryView,
  type AuditOmittedValue,
  type AuditSubAction,
  type AuditValueChange,
} from '@crag-to-all/shared-crag';
import type { AuditFilters } from '../../api/audit';
import { formatDateTime } from '../../utils/common/formatDate';

const MAX_SUMMARY_FIELDS = 3;
/** A one-change summary shows the values only when both are this short. */
const MAX_INLINE_VALUE_LENGTH = 40;
/** The action the route sub-actions sit under in the Action select. Routes change through a sector edit. */
const SUB_ACTION_PARENT: AuditAction = 'sector.update';
const ACTION_OPTION_PREFIX = 'action:';
const SUB_ACTION_OPTION_PREFIX = 'sub:';
/** The diff's element ops on `routes`, as the sub-action the server records for each. */
const ROUTE_CHANGE_SUB_ACTIONS: Readonly<Record<RouteItemChange['op'], AuditSubAction>> = {
  added: 'route.create',
  changed: 'route.update',
  removed: 'route.delete',
};

type RouteItemChange = Extract<AuditChange, { op: 'added' | 'changed' | 'removed' }>;

/** One field the summary names, with its values when they could be inlined. */
interface SummaryItem {
  field: string;
  change?: AuditValueChange;
}

function isOmittedValue(value: unknown): value is AuditOmittedValue {
  if (typeof value !== 'object' || value === null) return false;
  const omitted = value as Partial<AuditOmittedValue>;
  return omitted.omitted === true && typeof omitted.bytes === 'number';
}

function inlineValue(value: unknown): string | null {
  if (value === undefined) return '(none)';
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    const text = String(value);
    return text.length <= MAX_INLINE_VALUE_LENGTH ? text : null;
  }
  return null;
}

function isRouteItemChange(change: AuditChange): change is RouteItemChange {
  return change.field === 'routes' && (change.op === 'added' || change.op === 'changed' || change.op === 'removed');
}

/**
 * The fields to name. When the Action cell already lists the routes, an added
 * or removed route adds nothing here, and an edited route names its own fields.
 */
function summaryItems(changes: readonly AuditChange[], routesShown: boolean): SummaryItem[] {
  return changes.flatMap((change): SummaryItem[] => {
    if (change.op === 'set') return [{ field: change.field, change }];
    if (!routesShown || !isRouteItemChange(change)) return [{ field: change.field }];
    if (change.op !== 'changed') return [];
    return Object.entries(change.fields).map(([field, value]) => ({ field, change: value }));
  });
}

/** Readable names for the actions. A new action is a type error here until it has one. */
export const ACTION_LABELS: Record<AuditAction, string> = {
  'crag.create': 'Created crag',
  'crag.update': 'Edited crag',
  'crag.settings': 'Changed crag settings',
  'crag.delete': 'Deleted crag',
  'sector.create': 'Added sector',
  'sector.replace': 'Replaced sector',
  'sector.update': 'Edited sector',
  'sector.delete': 'Deleted sector',
  'member.upsert': 'Set member role',
  'member.delete': 'Removed member',
  'image.upload': 'Uploaded topo image',
  'gallery.upload': 'Uploaded gallery photo',
  'ascent.delete': 'Deleted ascent',
  'comment.delete': 'Deleted comment',
  'user.block': 'Blocked user',
  'user.unblock': 'Unblocked user',
};

/** Readable names for the sub-actions. A new one is a type error here until it has one. */
export const SUB_ACTION_LABELS: Record<AuditSubAction, string> = {
  'route.create': 'Route added',
  'route.update': 'Route edited',
  'route.delete': 'Route deleted',
};

export const TARGET_TYPE_LABELS: Record<AuditEntryView['target']['type'], string> = {
  crag: 'Crag',
  sector: 'Sector',
  member: 'Member',
  image: 'Image',
  ascent: 'Ascent',
  comment: 'Comment',
  user: 'User',
};

/**
 * The Action select, in order: every action, with the route sub-actions one
 * level under the sector edit. The nesting is only how the list reads: a
 * sub-action matches entries under any action, such as a sector delete that
 * took routes.
 */
export const ACTION_OPTIONS: readonly ActionOption[] = AUDIT_ACTIONS.flatMap((action): ActionOption[] => [
  { value: `${ACTION_OPTION_PREFIX}${action}`, label: ACTION_LABELS[action], depth: 0 },
  ...(action === SUB_ACTION_PARENT
    ? AUDIT_SUB_ACTIONS.map((subAction): ActionOption => ({
      value: `${SUB_ACTION_OPTION_PREFIX}${subAction}`,
      label: SUB_ACTION_LABELS[subAction],
      depth: 1,
    }))
    : []),
]);

export interface ActionOption {
  value: string;
  label: string;
  depth: 0 | 1;
}

/** The routes of one entry under one sub-action, in the order the entry lists them. */
export interface SubChangeGroup {
  action: AuditSubAction;
  routes: Array<{ id: string; label: string }>;
}

/** The selected option of the Action select, or `''` for all actions. */
export function actionOptionValue(filters: Pick<AuditFilters, 'action' | 'subAction'>): string {
  if (filters.subAction) return `${SUB_ACTION_OPTION_PREFIX}${filters.subAction}`;
  if (filters.action) return `${ACTION_OPTION_PREFIX}${filters.action}`;
  return '';
}

/** `filters` with the action or sub-action of an Action select option. One replaces the other. */
export function filtersWithActionOption(filters: AuditFilters, value: string): AuditFilters {
  const next: AuditFilters = { ...filters };
  delete next.action;
  delete next.subAction;
  const action = AUDIT_ACTIONS.find((item) => `${ACTION_OPTION_PREFIX}${item}` === value);
  const subAction = AUDIT_SUB_ACTIONS.find((item) => `${SUB_ACTION_OPTION_PREFIX}${item}` === value);
  if (action) next.action = action;
  if (subAction) next.subAction = subAction;
  return next;
}

/** The entry's routes by sub-action, added first, then edited, then deleted. A route with no name shows its id. */
export function groupSubChanges(entry: Pick<AuditEntryView, 'subChanges'>): SubChangeGroup[] {
  const subChanges = entry.subChanges ?? [];
  return AUDIT_SUB_ACTIONS.flatMap((action): SubChangeGroup[] => {
    const routes = subChanges
      .filter((change) => change.action === action)
      .map((change) => ({ id: change.id, label: change.label || change.id }));
    return routes.length > 0 ? [{ action, routes }] : [];
  });
}

/** `Route added`, `Route edited`, or `Route deleted` for one route in `changes`. Null for any other change. */
export function routeChangeLabel(change: AuditChange): string | null {
  return isRouteItemChange(change) ? SUB_ACTION_LABELS[ROUTE_CHANGE_SUB_ACTIONS[change.op]] : null;
}

/** The actor's current name or email, else the email the entry recorded, else the uid. */
export function actorLabel(entry: Pick<AuditEntryView, 'actor' | 'actorAccount'>): string {
  const { actor, actorAccount } = entry;
  if (actor.type === 'system') return actor.name;
  return actorAccount?.name || actorAccount?.email || actor.email || actor.uid;
}

/** The target's name at the time of the change, else its id. */
export function targetLabel(entry: Pick<AuditEntryView, 'target'>): string {
  return entry.target.label || entry.target.id;
}

/**
 * One line for the table. A single short change shows its values, such as
 * `role: admin → owner`. Otherwise the changed fields, up to three. A create
 * or a delete keeps the whole record instead of changes. When the entry lists
 * its routes, which the Action cell shows, an edited route names its own
 * fields, such as `grade: 6a → 6b`.
 */
export function summarizeChanges(
  entry: Pick<AuditEntryView, 'changes' | 'snapshot' | 'subChanges' | 'truncated'>,
): string {
  const { changes, snapshot, subChanges, truncated } = entry;
  const items = summaryItems(changes ?? [], (subChanges?.length ?? 0) > 0);
  let summary = '';
  if (items.length > 0) {
    const [only] = items;
    const before = only?.change ? inlineValue(only.change.before) : null;
    const after = only?.change ? inlineValue(only.change.after) : null;
    if (only && items.length === 1 && before !== null && after !== null) {
      summary = `${only.field}: ${before} → ${after}`;
    } else {
      const fields = [...new Set(items.map((item) => item.field))];
      const shown = fields.slice(0, MAX_SUMMARY_FIELDS).join(', ');
      const more = fields.length - MAX_SUMMARY_FIELDS;
      summary = more > 0 ? `${shown} +${more} more` : shown;
    }
  } else if (snapshot !== undefined) {
    summary = 'Full record';
  }
  if (truncated) summary = summary ? `${summary} (shortened)` : 'Shortened';
  return summary;
}

/** A value in a change or a snapshot, as text. Objects are indented JSON. */
export function formatAuditValue(value: unknown): string {
  if (value === undefined) return '(none)';
  if (isOmittedValue(value)) {
    return `(${Math.max(1, Math.round(value.bytes / 1024))} KB, not kept)`;
  }
  if (typeof value === 'string') return value === '' ? '(empty)' : value;
  return JSON.stringify(value, null, 2) ?? String(value);
}

/** Local date and time to the second, or the raw text when it is not a date. */
export function formatAuditTime(iso: string): string {
  return formatDateTime(iso, { seconds: true });
}
