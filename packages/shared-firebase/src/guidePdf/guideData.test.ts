import type { CragDocument, SectorDocument } from '@crag-to-all/shared-crag';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { loadCragGuide } from './guideData';

type StoredCrag = Pick<CragDocument, '_id' | 'name' | 'images'>;
type StoredSector = Pick<SectorDocument, 'cragId' | 'name' | 'geo' | 'routes' | 'images' | 'order'>;

/** Just the reads `loadCragGuide` makes. */
function fakeDb(crags: StoredCrag[], sectors: StoredSector[]): Db {
  return {
    collection: (name: string) =>
      name === 'crags'
        ? { findOne: async (filter: { _id: string }) => crags.find((crag) => crag._id === filter._id) ?? null }
        : {
            find: (filter: { cragId: string }) => ({
              toArray: async () => sectors.filter((sector) => sector.cragId === filter.cragId),
            }),
          },
  } as unknown as Db;
}

function storedSector(name: string, order: number): StoredSector {
  return { cragId: 'roshka', name, geo: null, routes: [], images: [], order };
}

describe('loadCragGuide', () => {
  it('returns null for a crag that does not exist', async () => {
    await expect(loadCragGuide(fakeDb([], []), 'roshka')).resolves.toBeNull();
  });

  it('puts sectors in name order whatever their stored order, numbers by value', async () => {
    const db = fakeDb(
      [{ _id: 'roshka', name: 'Roshka' }],
      [
        storedSector('Wall', 0),
        storedSector('New Vegas', 4),
        storedSector('Boulder #10', 1),
        storedSector('Arch', 3),
        storedSector('Boulder #3', 2),
      ],
    );

    const guide = await loadCragGuide(db, 'roshka');

    expect(guide?.sectors.map((sector) => sector.name)).toEqual([
      'Arch',
      'Boulder #3',
      'Boulder #10',
      'New Vegas',
      'Wall',
    ]);
  });

  it('keeps only what the guide prints', async () => {
    const db = fakeDb(
      [{ _id: 'roshka', name: 'Roshka', images: [{ imageFile: 'a.webp' }, { imageFile: 'b.webp', type: 'title' }] }],
      [
        {
          ...storedSector('Wall', 0),
          images: [{ imageFile: 'topo.jpg' }],
          routes: [
            {
              id: 'r1',
              externalId: 'upstream-1',
              name: 'Dragon',
              grade: '6a',
              sectorName: 'Wall',
              description: '',
              tags: ['Video beta'],
              ratingVotes: '3 votes',
              rating: 2,
              images: [{ imageFile: 'topo.jpg', routeIndex: 0 }],
              videos: [{ url: 'https://example.com', addedBy: 'someone' }],
            },
          ],
        },
      ],
    );

    const guide = await loadCragGuide(db, 'roshka');

    expect(guide).toEqual({
      cragId: 'roshka',
      name: 'Roshka',
      coverImageFile: 'b.webp',
      sectors: [
        {
          name: 'Wall',
          geo: null,
          topos: ['topo.jpg'],
          routes: [
            {
              name: 'Dragon',
              grade: '6a',
              description: '',
              tags: ['Video beta'],
              rating: 2,
              images: [{ imageFile: 'topo.jpg', routeIndex: 0 }],
            },
          ],
        },
      ],
    });
  });
});
