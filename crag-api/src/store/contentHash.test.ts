import { CRAG_DATA_PROTOCOL, type CragData } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import { cragContentHash } from './contentHash';

function sampleCrag(): CragData {
  return {
    protocolVersion: CRAG_DATA_PROTOCOL,
    id: 'roshka',
    source: 'external',
    name: 'Roshka',
    description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    trails: [],
    markers: [],
    sectors: [
      {
        id: 'sector-a',
        name: 'Main Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [
          {
            id: 'route-1',
            name: 'Classic',
            grade: '6a',
            sectorName: 'Main Wall',
            description: '',
            tags: [],
            images: [{ imageFile: 'a.jpg', routeIndex: 0 }],
          },
        ],
        images: [{ imageFile: 'a.jpg' }],
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'sector-b',
        name: 'Cave',
        geo: null,
        routes: [],
        images: [],
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    opentopoTilePack: {
      bbox: [42, 45, 43, 46],
      zoomMin: 10,
      zoomMax: 16,
      packVersion: 3,
      fetchedAt: 1,
      tileCount: 10,
      totalBytes: 100,
      archiveBytes: 90,
    },
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('cragContentHash', () => {
  it('returns a 64-character hex SHA-256', () => {
    expect(cragContentHash(sampleCrag())).toMatch(/^[a-f0-9]{64}$/);
  });

  it('ignores crag and sector write stamps', () => {
    const restamped = sampleCrag();
    restamped.version = 7;
    restamped.updatedAt = '2026-06-01T00:00:00.000Z';
    restamped.sectors[0].version = 9;
    restamped.sectors[1].updatedAt = '2026-06-02T00:00:00.000Z';
    expect(cragContentHash(restamped)).toBe(cragContentHash(sampleCrag()));
  });

  it('ignores route ascent counts', () => {
    const counted = sampleCrag();
    counted.sectors[0].routes[0].ascentCount = 12;
    expect(cragContentHash(counted)).toBe(cragContentHash(sampleCrag()));
  });

  it('ignores an incoming content hash', () => {
    const changed = sampleCrag();
    changed.contentHash = 'stale';
    expect(cragContentHash(changed)).toBe(cragContentHash(sampleCrag()));
  });

  it('changes when a tile pack is built or rebuilt', () => {
    const withoutPack = sampleCrag();
    delete withoutPack.opentopoTilePack;
    expect(cragContentHash(withoutPack)).not.toBe(cragContentHash(sampleCrag()));

    const rebuilt = sampleCrag();
    rebuilt.opentopoTilePack = { ...rebuilt.opentopoTilePack!, fetchedAt: 2 };
    expect(cragContentHash(rebuilt)).not.toBe(cragContentHash(sampleCrag()));
  });

  it('does not depend on object key order', () => {
    const { name, id, ...rest } = sampleCrag();
    const reordered = { ...rest, name, id } as CragData;
    expect(cragContentHash(reordered)).toBe(cragContentHash(sampleCrag()));
  });

  it('changes when a route grade changes', () => {
    const changed = sampleCrag();
    changed.sectors[0].routes[0].grade = '6b';
    expect(cragContentHash(changed)).not.toBe(cragContentHash(sampleCrag()));
  });

  it('changes when sectors are reordered', () => {
    const changed = sampleCrag();
    changed.sectors.reverse();
    expect(cragContentHash(changed)).not.toBe(cragContentHash(sampleCrag()));
  });

  it('changes when a new field appears', () => {
    const changed = { ...sampleCrag(), extra: 'value' } as CragData;
    expect(cragContentHash(changed)).not.toBe(cragContentHash(sampleCrag()));
  });

  it('changes with the protocol version', () => {
    const changed = { ...sampleCrag(), protocolVersion: CRAG_DATA_PROTOCOL + 1 };
    expect(cragContentHash(changed)).not.toBe(cragContentHash(sampleCrag()));
  });
});
