/**
 * Three-way merge of a save onto data that someone else changed meanwhile.
 * `base` is what this save started from, `mine` is what it wants, and
 * `theirs` is what the server holds now. A part that only one side changed
 * takes that side's value. A part that both changed differently is a
 * conflict: it is reported, or resolved with `mine` when the scope says so.
 */

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasUniqueKeys<T>(items: readonly T[], keyOf: (item: T) => string): boolean {
  const keys = items.map(keyOf);
  return keys.every((key) => typeof key === 'string' && key !== '') && new Set(keys).size === keys.length;
}

function resolveConflict<T>(mine: T, theirs: T, scope: MergeScope, conflict: EditConflict): T {
  if (scope.preferMine) return mine;
  scope.conflicts.push(conflict);
  return theirs;
}

/** True when `mine` should come first in the merged order. */
function mineOrderWins(
  base: readonly string[],
  mine: readonly string[],
  theirs: readonly string[],
  scope: MergeScope,
  conflict: EditConflict | undefined,
): boolean {
  const inBase = new Set(base);
  const inMine = new Set(mine);
  const inTheirs = new Set(theirs);
  const common = (keys: readonly string[]) => keys.filter(
    (key) => inBase.has(key) && inMine.has(key) && inTheirs.has(key),
  );
  const baseOrder = common(base);
  const mineOrder = common(mine);
  const theirsOrder = common(theirs);
  const mineMoved = !sameValue(mineOrder, baseOrder);
  const theirsMoved = !sameValue(theirsOrder, baseOrder);
  if (!mineMoved) return false;
  if (!theirsMoved || sameValue(mineOrder, theirsOrder)) return true;
  if (!conflict) return scope.preferMine;
  return resolveConflict(true, false, scope, conflict);
}

/**
 * `first` in its own order, then each kept key of `second` that `first` lacks,
 * placed after the key that comes before it in `second`, and after any keys
 * that only `first` put there.
 */
function weaveOrder(
  first: readonly string[],
  second: readonly string[],
  kept: ReadonlySet<string>,
): string[] {
  const order = first.filter((key) => kept.has(key));
  const placed = new Set(order);
  const inSecond = new Set(second);
  let previous: string | null = null;
  for (const key of second) {
    if (!kept.has(key)) continue;
    if (!placed.has(key)) {
      let at = previous === null ? 0 : order.indexOf(previous) + 1;
      while (at < order.length && !inSecond.has(order[at] as string)) at += 1;
      order.splice(at, 0, key);
      placed.add(key);
    }
    previous = key;
  }
  return order;
}

/** A change that this save and someone else's save both made, differently. */
export interface EditConflict {
  /** Field of the save, such as `routes` or `description`. */
  field: string;
  /** What both changed, for people: `the route "Classic"`, `the description`. */
  subject: string;
  /** Which part of it, when known: a route field such as `grade`, or `order`. */
  detail?: string;
}

/** One merge's conflicts, and how it resolves them. */
export interface MergeScope {
  /** Resolve every conflict with this save's value instead of reporting it. */
  preferMine: boolean;
  conflicts: EditConflict[];
}

export interface KeyedListMerge<T> {
  scope: MergeScope;
  keyOf: (item: T) => string;
  /** Merges an item that all three lists hold. */
  mergeItem: (base: T, mine: T, theirs: T) => T;
  /**
   * The conflict when one side removed an item that the other side changed.
   * Gets the item in `base`, and whether this save is the side that removed it.
   */
  removedConflict: (item: T, removedByMine: boolean) => EditConflict;
  /**
   * Whether the side that kept an item left it as it was in `base`, so the
   * other side's removal stands. Unset: `sameValue`.
   */
  sameItem?: (item: T, baseItem: T) => boolean;
  /** The conflict when both sides reordered differently. Unset: order is not reported. */
  orderConflict?: EditConflict;
  /** The conflict when the items lack unique keys, so the lists merge whole. */
  wholeConflict: EditConflict;
}

export interface IndexedListMerge<T> {
  scope: MergeScope;
  /** Merges the items at one position that all three lists hold. */
  mergeItem: (base: T, mine: T, theirs: T, index: number) => T;
  /** The conflict when a side removed items, so the lists merge whole. */
  wholeConflict: EditConflict;
}

/** Equal as JSON data. A missing property equals one set to `undefined`. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a)
      && Array.isArray(b)
      && a.length === b.length
      && a.every((item, index) => sameValue(item, b[index]));
  }
  if (!isFields(a) || !isFields(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => sameValue(a[key], b[key]));
}

/** One value as a whole. */
export function mergeValue<T>(
  base: T,
  mine: T,
  theirs: T,
  scope: MergeScope,
  conflict: EditConflict,
): T {
  if (sameValue(mine, theirs) || sameValue(theirs, base)) return mine;
  if (sameValue(mine, base)) return theirs;
  return resolveConflict(mine, theirs, scope, conflict);
}

/** An object property by property. A property that merges to `undefined` is left out. */
export function mergeFields<T extends object>(
  base: T,
  mine: T,
  theirs: T,
  mergeProperty: (base: unknown, mine: unknown, theirs: unknown, property: string) => unknown,
): T {
  const b = base as Fields;
  const m = mine as Fields;
  const t = theirs as Fields;
  const merged: Fields = {};
  for (const property of new Set([...Object.keys(m), ...Object.keys(t), ...Object.keys(b)])) {
    const value = mergeProperty(b[property], m[property], t[property], property);
    if (value !== undefined) merged[property] = value;
  }
  return merged as T;
}

/**
 * A list whose items each have a unique key, such as routes by `id`. Items
 * that one side added stay, next to the item before them on that side.
 * Without unique keys the lists merge as one value.
 */
export function mergeKeyedList<T>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  options: KeyedListMerge<T>,
): T[] {
  const { scope, keyOf, sameItem = sameValue } = options;
  if (![base, mine, theirs].every((items) => hasUniqueKeys(items, keyOf))) {
    return [...mergeValue(base, mine, theirs, scope, options.wholeConflict)];
  }
  const baseBy = new Map(base.map((item) => [keyOf(item), item]));
  const mineBy = new Map(mine.map((item) => [keyOf(item), item]));
  const theirsBy = new Map(theirs.map((item) => [keyOf(item), item]));
  const merged = new Map<string, T>();
  for (const key of new Set([...theirsBy.keys(), ...mineBy.keys(), ...baseBy.keys()])) {
    const b = baseBy.get(key);
    const m = mineBy.get(key);
    const t = theirsBy.get(key);
    let value: T | undefined;
    if (b !== undefined && m !== undefined && t !== undefined) {
      value = options.mergeItem(b, m, t);
    } else if (b !== undefined && m !== undefined) {
      // They removed it. Keep it only for an edit of mine that wins.
      value = sameItem(m, b) ? undefined : resolveConflict(m, undefined, scope, options.removedConflict(b, false));
    } else if (b !== undefined && t !== undefined) {
      // I removed it. Their edit since then wins unless mine does.
      value = sameItem(t, b) ? undefined : resolveConflict(undefined, t, scope, options.removedConflict(b, true));
    } else if (m !== undefined && t !== undefined) {
      // Both added the same new key, so it is this person's own earlier save
      // of the item: keys are random. Their copy is that save, so it is the base.
      value = options.mergeItem(t, m, t);
    } else {
      value = m ?? t;
    }
    if (value !== undefined) merged.set(key, value);
  }

  const kept = new Set(merged.keys());
  const baseKeys = base.map(keyOf);
  const mineKeys = mine.map(keyOf);
  const theirsKeys = theirs.map(keyOf);
  const order = mineOrderWins(baseKeys, mineKeys, theirsKeys, scope, options.orderConflict)
    ? weaveOrder(mineKeys, theirsKeys, kept)
    : weaveOrder(theirsKeys, mineKeys, kept);
  return order.map((key) => merged.get(key) as T);
}

/**
 * A list without keys, such as description sections, matched by position.
 * Items appended on either side stay, theirs first. An item I appended that
 * they appended too is most likely my own earlier save, so it stays once.
 * When a side has fewer items than `base`, positions no longer match, so the
 * lists merge as one value.
 */
export function mergeIndexedList<T>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  options: IndexedListMerge<T>,
): T[] {
  if (mine.length < base.length || theirs.length < base.length) {
    return [...mergeValue(base, mine, theirs, options.scope, options.wholeConflict)];
  }
  const shared = base.map((item, index) => (
    options.mergeItem(item, mine[index] as T, theirs[index] as T, index)
  ));
  const theirsAdded = theirs.slice(base.length);
  const mineAdded = mine.slice(base.length).filter(
    (item) => !theirsAdded.some((added) => sameValue(added, item)),
  );
  return [...shared, ...theirsAdded, ...mineAdded];
}
