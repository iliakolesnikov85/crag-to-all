import type { AscentView } from '@crag-to-all/shared-crag';

/** The API's order: newest day first, and on one day the latest saved first. */
export function newestFirst(a: AscentView, b: AscentView): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return 0;
}

/** The list with `ascent` added, or put in place of the ascent with its id, in the API's order. */
export function withAscent(list: readonly AscentView[], ascent: AscentView): AscentView[] {
  return [...list.filter((item) => item.id !== ascent.id), ascent].sort(newestFirst);
}

export function withoutAscent(list: readonly AscentView[], ascentId: string): AscentView[] {
  return list.filter((item) => item.id !== ascentId);
}
