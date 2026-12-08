import { describe, expect, it } from 'vitest';
import { bboxContains, bboxSpan, computeCragBounds, padBbox, tilesForBbox } from './geo';

describe('computeCragBounds', () => {
  it('returns null when nothing has coordinates', () => {
    expect(computeCragBounds({ sectors: [] })).toBeNull();
    expect(computeCragBounds({ sectors: [{ geo: null }] })).toBeNull();
  });

  it('covers sector points from documents, markers, and trails', () => {
    expect(
      computeCragBounds({
        sectors: [{ geo: { lat: 42, lon: 44 } }, { geo: null }],
        markers: [{ geo: { lat: 41.9, lon: 44.2 } }],
        trails: [{ points: [{ lat: 42.1, lon: 43.9 }] }],
      }),
    ).toEqual({ south: 41.9, west: 43.9, north: 42.1, east: 44.2 });
  });
});

describe('padBbox', () => {
  it('pads by the ratio of the span', () => {
    expect(padBbox({ south: 40, west: 40, north: 41, east: 42 }, 0.25, 0.001)).toEqual({
      south: 39.75,
      west: 39.5,
      north: 41.25,
      east: 42.5,
    });
  });

  it('uses the minimum padding for a single point', () => {
    expect(padBbox({ south: 42, west: 44, north: 42, east: 44 }, 0.25, 0.003)).toEqual({
      south: 41.997,
      west: 43.997,
      north: 42.003,
      east: 44.003,
    });
  });
});

describe('tilesForBbox', () => {
  const origin = { south: 0, west: 0, north: 0, east: 0 };

  it('returns the world tile at zoom 0 for a point at the origin', () => {
    expect(tilesForBbox(origin, 0, 0)).toEqual([{ z: 0, x: 0, y: 0 }]);
  });

  it('returns the expected tile at zoom 1 for a point at the origin', () => {
    expect(tilesForBbox(origin, 1, 1)).toEqual([{ z: 1, x: 1, y: 1 }]);
  });

  it('returns no tiles when zoomMin is above zoomMax', () => {
    expect(tilesForBbox(origin, 2, 1)).toEqual([]);
  });

  it('uses the edge row for latitudes past the Web Mercator limit', () => {
    // 89.9° and beyond would give NaN rows; padding pushes north past 90°.
    const tiles = tilesForBbox({ south: 89.897, west: 44, north: 90.003, east: 44.001 }, 2, 2);
    expect(tiles).toEqual([{ z: 2, x: 2, y: 0 }]);
  });

  it('uses the edge row near the south pole', () => {
    const tiles = tilesForBbox({ south: -90.003, west: 0, north: -89.9, east: 0 }, 3, 3);
    expect(tiles).toEqual([{ z: 3, x: 4, y: 7 }]);
  });

  it('keeps columns on the map when padding crosses ±180°', () => {
    const tiles = tilesForBbox({ south: 0, west: 179.99, north: 0, east: 180.01 }, 1, 1);
    expect(tiles).toEqual([{ z: 1, x: 1, y: 1 }]);
  });
});

describe('bboxSpan', () => {
  it('returns the larger of the two spans', () => {
    expect(bboxSpan({ south: 40, west: 40, north: 40.5, east: 41 })).toBe(1);
  });
});

describe('bboxContains', () => {
  const outer = { south: 40, west: 40, north: 41, east: 41 };

  it('accepts a box inside or on the edge', () => {
    expect(bboxContains(outer, { south: 40, west: 40.2, north: 40.8, east: 41 })).toBe(true);
  });

  it('rejects a box that crosses an edge', () => {
    expect(bboxContains(outer, { south: 39.9, west: 40.2, north: 40.8, east: 40.9 })).toBe(false);
  });
});
