import type { AuditAction, AuditChange, AuditSubAction, AuditSubChange } from '@crag-to-all/shared-crag';
import { isFields } from './diff';

/** The diff's element ops on a sector's `routes`, as route sub-actions. */
const ROUTE_SUB_ACTIONS: Readonly<Record<'added' | 'changed' | 'removed', AuditSubAction>> = {
  added: 'route.create',
  changed: 'route.update',
  removed: 'route.delete',
};

/** Actions whose created or deleted sector brings or takes its routes. */
const SECTOR_STATE_SUB_ACTIONS: Readonly<Partial<Record<AuditAction, AuditSubAction>>> = {
  'sector.create': 'route.create',
  'sector.delete': 'route.delete',
};

function subChange(action: AuditSubAction, id: string, label: string | undefined): AuditSubChange {
  return { action, id, ...(label ? { label } : {}) };
}

/**
 * One sub-change per route the diff added, changed, or removed. A reorder, or
 * a `set` of the whole list when routes have no unique ids, names no route.
 */
export function subChangesFromDiff(changes: readonly AuditChange[]): AuditSubChange[] {
  return changes.flatMap((change) => {
    if (change.field !== 'routes') return [];
    if (change.op !== 'added' && change.op !== 'changed' && change.op !== 'removed') return [];
    return [subChange(ROUTE_SUB_ACTIONS[change.op], change.key, change.label)];
  });
}

/**
 * The routes of a sector that `action` created or deleted whole, as
 * `route.create` or `route.delete`. Empty for any other action.
 */
export function subChangesFromState(action: AuditAction, state: object | undefined): AuditSubChange[] {
  const subAction = SECTOR_STATE_SUB_ACTIONS[action];
  const routes = (state as { routes?: unknown } | undefined)?.routes;
  if (!subAction || !Array.isArray(routes)) return [];
  return routes.flatMap((route) => {
    if (!isFields(route) || typeof route.id !== 'string' || route.id === '') return [];
    const label = typeof route.name === 'string' ? route.name : undefined;
    return [subChange(subAction, route.id, label)];
  });
}
