import { describe, expect, it } from 'vitest';
import { sampleCragData } from '../../test/fixtures/cragData';
import type { CragData, Sector } from '../../types';
import { ascentCountLabel, hasAscentCounts, withAscentCountsFrom, withRouteAscentCount } from './ascentCount';

function counted(counts: Readonly<Record<string, number>>): CragData {
  return {
    ...sampleCragData,
    sectors: sampleCragData.sectors.map((sector) => ({
      ...sector,
      routes: sector.routes.map((route) => (
        counts[route.name] !== undefined ? { ...route, ascentCount: counts[route.name] } : route
      )),
    })),
  };
}

function countsOf(data: CragData): Record<string, number | undefined> {
  return Object.fromEntries(
    data.sectors.flatMap((sector) => sector.routes.map((route) => [route.name, route.ascentCount])),
  );
}

const classicId = sampleCragData.sectors[0].routes[0].id;

describe('ascentCountLabel', () => {
  it('says ascent for one and ascents otherwise', () => {
    expect(ascentCountLabel(0)).toBe('0 ascents');
    expect(ascentCountLabel(1)).toBe('1 ascent');
    expect(ascentCountLabel(12)).toBe('12 ascents');
  });
});

describe('withRouteAscentCount', () => {
  it('moves only that route\'s count, and never below 0', () => {
    const data = counted({ Classic: 1, Mystery: 4 });

    expect(countsOf(withRouteAscentCount(data, classicId, 1))).toEqual({ Classic: 2, Mystery: 4 });
    expect(countsOf(withRouteAscentCount(data, classicId, -1))).toEqual({ Classic: 0, Mystery: 4 });
    expect(countsOf(withRouteAscentCount(counted({ Classic: 0 }), classicId, -1)).Classic).toBe(0);
    expect(countsOf(data)).toEqual({ Classic: 1, Mystery: 4 });
  });

  it('returns the same crag when the route has no count or is not there', () => {
    const withoutCounts = counted({});
    expect(withRouteAscentCount(withoutCounts, classicId, 1)).toBe(withoutCounts);
    const data = counted({ Classic: 1 });
    expect(withRouteAscentCount(data, 'gone', 1)).toBe(data);
  });
});

describe('withAscentCountsFrom', () => {
  const previous: Sector = counted({ Classic: 3, Mystery: 1 }).sectors[0];

  it('keeps the counts of routes that are still there, and gives a new route 0', () => {
    const saved: Sector = {
      ...sampleCragData.sectors[0],
      routes: [
        { ...sampleCragData.sectors[0].routes[0], grade: '7a' },
        { ...sampleCragData.sectors[0].routes[1], id: 'new-route', name: 'Fresh' },
      ],
    };

    const next = withAscentCountsFrom(previous, saved, true);

    expect(next.routes.map((route) => [route.name, route.grade, route.ascentCount])).toEqual([
      ['Classic', '7a', 3],
      ['Fresh', '?', 0],
    ]);
  });

  it('gives 0 to the routes of a sector that had none, when the crag has counts', () => {
    const empty: Sector = { ...sampleCragData.sectors[0], routes: [] };
    const saved = sampleCragData.sectors[0];

    for (const before of [empty, undefined]) {
      expect(withAscentCountsFrom(before, saved, true).routes.map((route) => route.ascentCount))
        .toEqual(saved.routes.map(() => 0));
    }
  });

  it('adds no counts to a crag without them', () => {
    const saved = sampleCragData.sectors[0];
    expect(withAscentCountsFrom(sampleCragData.sectors[0], saved, false)).toBe(saved);
    expect(withAscentCountsFrom(undefined, saved, false)).toBe(saved);
  });
});

describe('hasAscentCounts', () => {
  it('is true when any route of the crag has a count, also 0', () => {
    expect(hasAscentCounts(counted({ Classic: 0 }).sectors)).toBe(true);
    expect(hasAscentCounts(sampleCragData.sectors)).toBe(false);
    expect(hasAscentCounts([])).toBe(false);
  });
});
