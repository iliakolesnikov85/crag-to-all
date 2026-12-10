import { isDeepStrictEqual } from 'node:util';
import type { AuditChange, AuditOmittedValue, AuditValueChange } from '@crag-to-all/shared-crag';

/** Every write sets these. The entry's `versions` records the version. */
const IGNORED_FIELDS: ReadonlySet<string> = new Set(['version', 'updatedAt']);
/** Element properties that name an element, tried in order: routes have `id`, images `imageFile`. */
const ITEM_KEYS = ['id', 'imageFile'] as const;
/** Copied onto every route from its sector's name. A rename shows on the sector's `name`. */
const DERIVED_ITEM_FIELDS: ReadonlySet<string> = new Set(['sectorName']);

type Fields = Record<string, unknown>;

/** Fields of both objects in order, `before`'s first. */
function fieldNames(before: Fields, after: Fields, ignored: ReadonlySet<string>): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => !ignored.has(name));
}

function valueChange(before: unknown, after: unknown): AuditValueChange {
  return {
    ...(before !== undefined ? { before: capAuditValue(before) } : {}),
    ...(after !== undefined ? { after: capAuditValue(after) } : {}),
  };
}

/** The property every element of both arrays has, as a unique string. Null when none fits. */
function itemKeyOf(before: unknown, after: unknown): (typeof ITEM_KEYS)[number] | null {
  const lists = [before ?? [], after ?? []];
  if (!lists.every(Array.isArray)) return null;
  const items = (lists as unknown[][]).flat();
  if (items.length === 0) return null;
  return ITEM_KEYS.find((key) => lists.every((list) => {
    const keys = (list as unknown[]).map((item) => (isFields(item) ? item[key] : undefined));
    return keys.every((value) => typeof value === 'string') && new Set(keys).size === keys.length;
  })) ?? null;
}

function itemLabel(item: Fields): string | undefined {
  return typeof item.name === 'string' ? item.name : undefined;
}

function diffItems(field: string, key: string, before: Fields[], after: Fields[]): AuditChange[] {
  const beforeByKey = new Map(before.map((item) => [item[key] as string, item]));
  const afterByKey = new Map(after.map((item) => [item[key] as string, item]));
  const changes: AuditChange[] = [];
  for (const [itemKey, item] of beforeByKey) {
    if (afterByKey.has(itemKey)) continue;
    const label = itemLabel(item);
    changes.push({
      op: 'removed', field, key: itemKey, ...(label ? { label } : {}), value: capAuditValue(item),
    });
  }
  for (const [itemKey, item] of afterByKey) {
    const previous = beforeByKey.get(itemKey);
    const label = itemLabel(item);
    if (!previous) {
      changes.push({
        op: 'added', field, key: itemKey, ...(label ? { label } : {}), value: capAuditValue(item),
      });
      continue;
    }
    const fields: Record<string, AuditValueChange> = {};
    for (const name of fieldNames(previous, item, DERIVED_ITEM_FIELDS)) {
      if (!isDeepStrictEqual(previous[name], item[name])) {
        fields[name] = valueChange(previous[name], item[name]);
      }
    }
    if (Object.keys(fields).length > 0) {
      changes.push({ op: 'changed', field, key: itemKey, ...(label ? { label } : {}), fields });
    }
  }
  const keptBefore = [...beforeByKey.keys()].filter((itemKey) => afterByKey.has(itemKey));
  const keptAfter = [...afterByKey.keys()].filter((itemKey) => beforeByKey.has(itemKey));
  if (!isDeepStrictEqual(keptBefore, keptAfter)) changes.push({ op: 'reordered', field });
  return changes;
}

/** A value larger than this, serialized, is kept only as its size. */
export const MAX_AUDIT_VALUE_BYTES = 16 * 1024;

/** A plain object, not an array or null. */
export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Serialized size. Infinity for a value JSON cannot hold, so it is always over a cap. */
export function byteSize(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? '');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** `value`, or a size marker when it is over `maxBytes` serialized. */
export function capAuditValue(
  value: unknown,
  maxBytes = MAX_AUDIT_VALUE_BYTES,
): unknown | AuditOmittedValue {
  const bytes = byteSize(value);
  return bytes > maxBytes ? { omitted: true, bytes } : value;
}

/**
 * What changed between two states of one document, as the API returns them.
 * Arrays whose elements all have a unique `id` (routes) or `imageFile`
 * (images) are compared element by element, so one edited route is one small
 * change. Any other field that differs is kept whole before and after, each
 * value capped at `MAX_AUDIT_VALUE_BYTES`.
 */
export function diffForAudit(before: object, after: object): AuditChange[] {
  const previous = before as Fields;
  const next = after as Fields;
  const changes: AuditChange[] = [];
  for (const field of fieldNames(previous, next, IGNORED_FIELDS)) {
    const from = previous[field];
    const to = next[field];
    if (isDeepStrictEqual(from, to)) continue;
    const key = itemKeyOf(from, to);
    if (key) {
      changes.push(...diffItems(field, key, (from ?? []) as Fields[], (to ?? []) as Fields[]));
    } else {
      changes.push({ op: 'set', field, ...valueChange(from, to) });
    }
  }
  return changes;
}
