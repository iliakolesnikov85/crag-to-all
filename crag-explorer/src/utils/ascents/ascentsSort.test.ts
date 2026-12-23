import type { AscentRouteView, AscentView } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ASCENT_SORT, nextAscentSort, sortAscents, type AscentSort } from './ascentsSort';

function ascent(
  id: string,
  fields: Partial<AscentView> = {},
  route: Partial<AscentRouteView> = {},
): AscentView {
  const date = fields.date ?? '2026-11-01';
  const createdAt = fields.createdAt ?? `${date}T10:00:00.000Z`;
  return {
    id,
    date,
    type: 'redpoint',
    gradeOpinion: '6A',
    createdAt,
    updatedAt: createdAt,
    ...fields,
    route: {
      id: `route-${id}`,
      name: id,
      grade: '6A',
      type: 'Boulder',
      sectorId: 's1',
      sectorName: 'Main Wall',
      cragId: 'shulaveri',
      cragName: 'Shulaveri',
      ...route,
    },
  };
}

function order(list: AscentView[], sort: AscentSort): string[] {
  return sortAscents(list, sort).map((item) => item.id);
}

describe('sortAscents', () => {
  it('puts the newest day first by default, and the latest save first on one day', () => {
    const list = [
      ascent('old', { date: '2026-10-01' }),
      ascent('morning', { date: '2026-11-28', createdAt: '2026-11-28T08:00:00.000Z' }),
      ascent('evening', { date: '2026-11-28', createdAt: '2026-11-28T20:00:00.000Z' }),
    ];

    expect(order(list, DEFAULT_ASCENT_SORT)).toEqual(['evening', 'morning', 'old']);
    expect(order(list, { field: 'date', direction: 'asc' })).toEqual(['old', 'morning', 'evening']);
  });

  it('sorts route and crag names without regard to case', () => {
    const list = [
      ascent('b', {}, { name: 'beta', cragName: 'alpha crag' }),
      ascent('a', {}, { name: 'Alpha', cragName: 'Zeta Crag' }),
    ];

    expect(order(list, { field: 'route', direction: 'asc' })).toEqual(['a', 'b']);
    expect(order(list, { field: 'crag', direction: 'asc' })).toEqual(['b', 'a']);
    expect(order(list, { field: 'crag', direction: 'desc' })).toEqual(['a', 'b']);
  });

  it('sorts grades from easy to hard and keeps unknown grades last either way', () => {
    const list = [
      ascent('hard', {}, { grade: '7A' }),
      ascent('unknown', {}, { grade: '?' }),
      ascent('plus', {}, { grade: '6A+' }),
      ascent('blank', {}, { grade: '' }),
      ascent('easy', {}, { grade: '6a' }),
      ascent('warmup', {}, { grade: '5' }),
      ascent('warmup-plus', {}, { grade: '5+' }),
    ];

    expect(order(list, { field: 'grade', direction: 'asc' }).slice(0, 5))
      .toEqual(['warmup', 'warmup-plus', 'easy', 'plus', 'hard']);
    expect(order(list, { field: 'grade', direction: 'desc' }).slice(0, 5))
      .toEqual(['hard', 'plus', 'easy', 'warmup-plus', 'warmup']);
    expect(order(list, { field: 'grade', direction: 'desc' }).slice(5).sort()).toEqual(['blank', 'unknown']);
  });

  it('keeps routes with no type last when sorting by type', () => {
    const list = [
      ascent('none', {}, { type: undefined }),
      ascent('sport', {}, { type: 'Sport' }),
      ascent('boulder', {}, { type: 'Boulder' }),
    ];

    expect(order(list, { field: 'routeType', direction: 'asc' })).toEqual(['boulder', 'sport', 'none']);
    expect(order(list, { field: 'routeType', direction: 'desc' })).toEqual(['sport', 'boulder', 'none']);
  });

  it('sorts ascent types onsight, flash, red point', () => {
    const list = [
      ascent('redpoint', { type: 'redpoint' }),
      ascent('onsight', { type: 'onsight' }),
      ascent('flash', { type: 'flash' }),
    ];

    expect(order(list, { field: 'ascentType', direction: 'asc' })).toEqual(['onsight', 'flash', 'redpoint']);
  });

  it('breaks a tie with the newest ascent first', () => {
    const list = [
      ascent('older', { date: '2026-10-01' }, { name: 'Same' }),
      ascent('newer', { date: '2026-11-01' }, { name: 'Same' }),
    ];

    expect(order(list, { field: 'route', direction: 'asc' })).toEqual(['newer', 'older']);
    expect(order(list, { field: 'route', direction: 'desc' })).toEqual(['newer', 'older']);
  });

  it('leaves the list it was given as it was', () => {
    const list = [ascent('a', { date: '2026-01-01' }), ascent('b', { date: '2026-02-01' })];

    sortAscents(list, DEFAULT_ASCENT_SORT);

    expect(list.map((item) => item.id)).toEqual(['a', 'b']);
  });
});

describe('nextAscentSort', () => {
  it('turns the same column the other way', () => {
    expect(nextAscentSort({ field: 'grade', direction: 'asc' }, 'grade')).toEqual({ field: 'grade', direction: 'desc' });
    expect(nextAscentSort({ field: 'grade', direction: 'desc' }, 'grade')).toEqual({ field: 'grade', direction: 'asc' });
  });

  it('starts a new column easy or A first, and the date column newest first', () => {
    expect(nextAscentSort(DEFAULT_ASCENT_SORT, 'grade')).toEqual({ field: 'grade', direction: 'asc' });
    expect(nextAscentSort({ field: 'grade', direction: 'asc' }, 'date')).toEqual({ field: 'date', direction: 'desc' });
  });
});
