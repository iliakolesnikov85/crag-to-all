import { describe, expect, it } from 'vitest';
import { buildPagerItems, recordNextCursor } from './pager';

describe('buildPagerItems', () => {
  it('lists every page when there are 7 or fewer', () => {
    expect(buildPagerItems(1, 1)).toEqual([1]);
    expect(buildPagerItems(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('keeps the first six pages when current is near the start', () => {
    expect(buildPagerItems(1, 10)).toEqual([1, 2, 3, 4, 5, 6, 'ellipsis', 10]);
    expect(buildPagerItems(4, 10)).toEqual([1, 2, 3, 4, 5, 6, 'ellipsis', 10]);
  });

  it('keeps the last six pages when current is near the end', () => {
    expect(buildPagerItems(7, 10)).toEqual([1, 'ellipsis', 5, 6, 7, 8, 9, 10]);
    expect(buildPagerItems(10, 10)).toEqual([1, 'ellipsis', 5, 6, 7, 8, 9, 10]);
  });

  it('shows a window around the current page in the middle', () => {
    expect(buildPagerItems(5, 10)).toEqual([
      1,
      'ellipsis',
      4,
      5,
      6,
      'ellipsis',
      10,
    ]);
    expect(buildPagerItems(6, 10)).toEqual([
      1,
      'ellipsis',
      5,
      6,
      7,
      'ellipsis',
      10,
    ]);
  });
});

describe('recordNextCursor', () => {
  it('adds the next page when a page returns a cursor', () => {
    expect(recordNextCursor([null], 1, 'c2')).toEqual([null, 'c2']);
    expect(recordNextCursor([null, 'c2'], 2, 'c3')).toEqual([null, 'c2', 'c3']);
  });

  it('keeps the same array when nothing changed', () => {
    const cursors = [null, 'c2', 'c3'];
    expect(recordNextCursor(cursors, 1, 'c2')).toBe(cursors);
    expect(recordNextCursor(cursors, 2, 'c3')).toBe(cursors);
    const last = [null, 'c2'];
    expect(recordNextCursor(last, 2, null)).toBe(last);
  });

  it('keeps later pages when an earlier page returns the known cursor', () => {
    expect(recordNextCursor([null, 'c2', 'c3', 'c4'], 1, 'c2')).toEqual([null, 'c2', 'c3', 'c4']);
  });

  it('forgets later pages when the next cursor changed', () => {
    expect(recordNextCursor([null, 'c2', 'c3'], 1, 'new')).toEqual([null, 'new']);
  });

  it('forgets later pages when a page turns out to be the last', () => {
    expect(recordNextCursor([null, 'c2', 'c3'], 2, null)).toEqual([null, 'c2']);
    expect(recordNextCursor([null], 1, null)).toEqual([null]);
  });
});
