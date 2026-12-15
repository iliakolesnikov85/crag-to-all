import { useCallback, useState } from 'react';
import { recordNextCursor } from '../utils/common/pager';

interface CursorPagesState {
  resetKey: string;
  page: number;
  cursors: ReadonlyArray<string | null>;
}

function firstPage(resetKey: string): CursorPagesState {
  return { resetKey, page: 1, cursors: [null] };
}

export interface CursorPages {
  /** 1-based. */
  page: number;
  /** The cursor that opens `page`. Null for page 1. */
  cursor: string | null;
  /** Pages seen so far, plus the next one when the last page seen has a next cursor. */
  totalPages: number;
  setPage: (page: number) => void;
  /** Call with the `nextCursor` a loaded page returned. */
  recordNext: (page: number, nextCursor: string | null) => void;
}

/**
 * Page state for an API that pages by cursor and gives no total, such as the
 * audit log. Pages already seen stay reachable, and so does the next one.
 * A new `resetKey`, such as other filters, goes back to page 1.
 */
export function useCursorPages(resetKey: string): CursorPages {
  const [state, setState] = useState<CursorPagesState>(() => firstPage(resetKey));
  let current = state;
  if (state.resetKey !== resetKey) {
    // Adjusting state while rendering, so the old filters' page is never requested.
    current = firstPage(resetKey);
    setState(current);
  }

  const setPage = useCallback((page: number) => {
    setState((prev) => {
      const next = Math.min(Math.max(1, page), prev.cursors.length);
      return next === prev.page ? prev : { ...prev, page: next };
    });
  }, []);

  const recordNext = useCallback((page: number, nextCursor: string | null) => {
    setState((prev) => {
      const cursors = recordNextCursor(prev.cursors, page, nextCursor);
      return cursors === prev.cursors ? prev : { ...prev, cursors };
    });
  }, []);

  return {
    page: current.page,
    cursor: current.cursors[current.page - 1] ?? null,
    totalPages: current.cursors.length,
    setPage,
    recordNext,
  };
}
