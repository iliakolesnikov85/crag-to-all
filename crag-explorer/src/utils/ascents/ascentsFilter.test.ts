import type { AscentRouteView, AscentView } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import { applyAscentFilters, EMPTY_ASCENT_FILTERS, type AscentFilters } from './ascentsFilter';

function ascent(id: string, fields: Partial<AscentView> = {}, route: Partial<AscentRouteView> = {}): AscentView {
  const date = fields.date ?? '2026-11-01';
  return {
    id,
    date,
    type: 'redpoint',
    gradeOpinion: '6A',
    createdAt: `${date}T10:00:00.000Z`,
    updatedAt: `${date}T10:00:00.000Z`,
    ...fields,
    route: {
      id: `route-${id}`,
      name: `Route ${id}`,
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

const logbook: AscentView[] = [
  ascent('ocelot', { date: '2026-11-28', type: 'redpoint' }, { name: 'Ocelot', grade: '6B+' }),
  ascent('fox', { date: '2026-11-20', type: 'flash' }, { name: 'Gray Fox', grade: '6C+', sectorName: 'Fox Wall' }),
  ascent('classic', { date: '2026-10-05', type: 'onsight' }, {
    name: 'Classic',
    grade: '6a',
    type: 'Sport',
    cragId: 'roshka',
    cragName: 'Roshka',
  }),
  ascent('mystery', { date: '2026-09-01', type: 'flash' }, { name: 'Mystery', grade: '?', type: undefined }),
];

function ids(filters: Partial<AscentFilters>, list: AscentView[] = logbook): string[] {
  return applyAscentFilters(list, { ...EMPTY_ASCENT_FILTERS, ...filters }).ascents.map((item) => item.id);
}

describe('applyAscentFilters', () => {
  it('keeps every ascent, in order, with no filter set', () => {
    const result = applyAscentFilters(logbook, EMPTY_ASCENT_FILTERS);

    expect(result.ascents).toEqual(logbook);
    expect(result.activeCount).toBe(0);
    expect(result.grades).toEqual(['6A', '6B', '6C']);
    expect(result.gradeRange).toEqual([0, 2]);
    expect(result.routeTypes).toEqual(['Boulder', 'Sport']);
  });

  it('searches route, sector, and crag names, from two letters, in any case', () => {
    expect(ids({ search: 'ocel' })).toEqual(['ocelot']);
    expect(ids({ search: 'FOX WALL' })).toEqual(['fox']);
    expect(ids({ search: ' roshka ' })).toEqual(['classic']);
    expect(ids({ search: 'o' })).toHaveLength(logbook.length);
  });

  it('does not count the search as a filter', () => {
    expect(applyAscentFilters(logbook, { ...EMPTY_ASCENT_FILTERS, search: 'fox' }).activeCount).toBe(0);
  });

  it('keeps the chosen route types and drops routes with no type', () => {
    expect(ids({ routeTypes: ['Sport'] })).toEqual(['classic']);
    expect(ids({ routeTypes: ['Boulder', 'Sport'] })).toEqual(['ocelot', 'fox', 'classic']);
  });

  it('still offers a chosen route type that left the logbook, so it can be cleared', () => {
    const result = applyAscentFilters(logbook.slice(0, 2), { ...EMPTY_ASCENT_FILTERS, routeTypes: ['Sport'] });

    expect(result.routeTypes).toEqual(['Boulder', 'Sport']);
    expect(result.ascents).toEqual([]);
  });

  it('keeps the grades in range and drops unknown grades once the range is narrowed', () => {
    expect(ids({ gradeRange: ['6B', '6C'] })).toEqual(['ocelot', 'fox']);
    expect(ids({ gradeRange: ['6A', '6C'] })).toEqual(['ocelot', 'fox', 'classic', 'mystery']);
    expect(applyAscentFilters(logbook, { ...EMPTY_ASCENT_FILTERS, gradeRange: ['6A', '6C'] }).activeCount).toBe(0);
  });

  it('puts the handles on the grades of the logbook inside the chosen range', () => {
    const result = applyAscentFilters(logbook, { ...EMPTY_ASCENT_FILTERS, gradeRange: ['6B', '8A'] });

    expect(result.gradeRange).toEqual([1, 2]);
    expect(result.ascents.map((item) => item.id)).toEqual(['ocelot', 'fox']);
    expect(applyAscentFilters(logbook, { ...EMPTY_ASCENT_FILTERS, gradeRange: ['5', '6B'] }).gradeRange)
      .toEqual([0, 1]);

    const single = applyAscentFilters([logbook[0]], { ...EMPTY_ASCENT_FILTERS, gradeRange: ['6B', '6C'] });
    expect(single.gradeRange).toEqual([0, 0]);
    expect(single.ascents).toHaveLength(1);
    expect(single.activeCount).toBe(0);
  });

  it('keeps the chosen grades when the logbook gains or loses a grade', () => {
    const range: AscentFilters['gradeRange'] = ['6B', '6C'];
    const withoutEasiest = logbook.filter((item) => item.id !== 'classic');
    const withEasier = [...logbook, ascent('warmup', {}, { grade: '5' })];

    const lost = applyAscentFilters(withoutEasiest, { ...EMPTY_ASCENT_FILTERS, gradeRange: range });
    expect(lost.grades).toEqual(['6B', '6C']);
    expect(lost.gradeRange).toEqual([0, 1]);
    expect(lost.ascents.map((item) => item.id)).toEqual(['ocelot', 'fox', 'mystery']);

    const gained = applyAscentFilters(withEasier, { ...EMPTY_ASCENT_FILTERS, gradeRange: range });
    expect(gained.grades).toEqual(['5', '6A', '6B', '6C']);
    expect(gained.gradeRange).toEqual([2, 3]);
    expect(gained.ascents.map((item) => item.id)).toEqual(['ocelot', 'fox']);
  });

  it('shows the whole scale when the chosen range holds none of the grades left', () => {
    const withoutEasiest = logbook.filter((item) => item.id !== 'classic');
    const result = applyAscentFilters(withoutEasiest, { ...EMPTY_ASCENT_FILTERS, gradeRange: ['6A', '6A'] });

    expect(result.gradeRange).toEqual([0, 1]);
    expect(result.ascents).toEqual(withoutEasiest);
    expect(result.activeCount).toBe(0);
  });

  it('keeps the days from and until the chosen ones, both included', () => {
    expect(ids({ from: '2026-11-20' })).toEqual(['ocelot', 'fox']);
    expect(ids({ until: '2026-10-05' })).toEqual(['classic', 'mystery']);
    expect(ids({ from: '2026-10-05', until: '2026-11-20' })).toEqual(['fox', 'classic']);
  });

  it('keeps the chosen ascent types', () => {
    expect(ids({ ascentTypes: ['flash'] })).toEqual(['fox', 'mystery']);
    expect(ids({ ascentTypes: ['onsight', 'redpoint'] })).toEqual(['ocelot', 'classic']);
  });

  it('counts each kind of filter once', () => {
    const result = applyAscentFilters(logbook, {
      search: 'fox',
      routeTypes: ['Boulder', 'Sport'],
      gradeRange: ['6B', '6C'],
      from: '2026-01-01',
      until: '2026-12-31',
      ascentTypes: ['flash', 'redpoint'],
    });

    expect(result.activeCount).toBe(4);
    expect(result.ascents.map((item) => item.id)).toEqual(['fox']);
  });

  it('keeps the grades and route types of the whole logbook while filters narrow it', () => {
    const result = applyAscentFilters(logbook, { ...EMPTY_ASCENT_FILTERS, search: 'classic' });

    expect(result.grades).toEqual(['6A', '6B', '6C']);
    expect(result.routeTypes).toEqual(['Boulder', 'Sport']);
  });
});
