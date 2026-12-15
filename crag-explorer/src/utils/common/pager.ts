export type PagerItem = number | 'ellipsis';

export function buildPagerItems(currentPage: number, totalPages: number): PagerItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const showLeftEllipsis = currentPage > 4;
  const showRightEllipsis = currentPage < totalPages - 3;

  if (!showLeftEllipsis) {
    return [...Array.from({ length: 6 }, (_, i) => i + 1), 'ellipsis', totalPages];
  }

  if (!showRightEllipsis) {
    return [1, 'ellipsis', ...Array.from({ length: 6 }, (_, i) => totalPages - 5 + i)];
  }

  return [1, 'ellipsis', currentPage - 1, currentPage, currentPage + 1, 'ellipsis', totalPages];
}

/**
 * Cursors of the pages known so far for server-side cursor paging:
 * `cursors[i]` opens page `i + 1`, and page 1 has the null cursor.
 *
 * Records the cursor a loaded `page` returned for the next page. When it is
 * the one already known, later pages stay, so the user can go back and forward
 * again. When it differs, the pages after this one start elsewhere now, so
 * they are forgotten. Returns the same array when nothing changed, so a React
 * state update can skip a render.
 */
export function recordNextCursor(
  cursors: ReadonlyArray<string | null>,
  page: number,
  nextCursor: string | null,
): ReadonlyArray<string | null> {
  if (nextCursor === null) {
    return cursors.length === page ? cursors : cursors.slice(0, page);
  }
  if (cursors.length > page && cursors[page] === nextCursor) return cursors;
  return [...cursors.slice(0, page), nextCursor];
}
