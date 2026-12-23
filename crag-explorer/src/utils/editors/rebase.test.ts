import { MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import type { CragImage, DescriptionSection, Route, RouteImage, Sector } from '../../types';
import { describeConflicts, rebaseCragPatch, rebaseCragSettings, rebaseSectorPatch } from './rebase';

const TOPO = 'wall.jpg';
const OTHER_TOPO = 'cave.jpg';

function route(id: string, overrides: Partial<Route> = {}): Route {
  return {
    id,
    name: id,
    grade: '6a',
    sectorName: 'Main Wall',
    description: '',
    tags: [],
    images: [],
    ...overrides,
  };
}

function drawn(routeIndex: number, imageFile = TOPO): RouteImage {
  return { imageFile, routeIndex, line: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }] };
}

function sector(routes: Route[], overrides: Partial<Sector> = {}): Sector {
  return {
    id: 'sector-1',
    name: 'Main Wall',
    geo: { lat: 42, lon: 44 },
    routes,
    images: [{ imageFile: TOPO }, { imageFile: OTHER_TOPO }],
    version: 1,
    ...overrides,
  };
}

const alpha = route('alpha');
const bravo = route('bravo');
const charlie = route('charlie');
const base = sector([alpha, bravo, charlie]);

describe('rebaseSectorPatch routes', () => {
  it('keeps their edit of one route and mine of another', () => {
    const latest = sector([alpha, { ...bravo, grade: '7a' }, charlie], { version: 2 });

    const result = rebaseSectorPatch(base, { routes: [{ ...alpha, grade: '6b' }, bravo, charlie] }, latest);

    expect(result).toEqual({
      ok: true,
      patch: { routes: [{ ...alpha, grade: '6b' }, { ...bravo, grade: '7a' }, charlie] },
    });
  });

  it('keeps different fields of the same route from both sides', () => {
    const latest = sector([{ ...alpha, description: 'Crimpy' }, bravo, charlie], { version: 2 });

    const result = rebaseSectorPatch(base, { routes: [{ ...alpha, grade: '6b' }, bravo, charlie] }, latest);

    expect(result).toEqual({
      ok: true,
      patch: { routes: [{ ...alpha, grade: '6b', description: 'Crimpy' }, bravo, charlie] },
    });
  });

  it('reports the same field of the same route, and puts mine over it when asked', () => {
    const latest = sector([{ ...alpha, grade: '6a+' }, bravo, charlie], { version: 2 });
    const patch = { routes: [{ ...alpha, grade: '6b' }, bravo, charlie] };

    expect(rebaseSectorPatch(base, patch, latest)).toEqual({
      ok: false,
      conflicts: [{ field: 'routes', subject: 'the route "alpha"', detail: 'grade' }],
    });
    expect(rebaseSectorPatch(base, patch, latest, { preferMine: true })).toEqual({ ok: true, patch });
  });

  it('takes their ascent count, which no edit changes, without a conflict', () => {
    const counted = sector([{ ...alpha, ascentCount: 2 }, bravo, charlie]);
    const latest = sector([{ ...alpha, ascentCount: 3 }, bravo, charlie], { version: 2 });
    // An editor that drops the count, and one that keeps the count it was opened with.
    for (const mine of [{ ...alpha, grade: '6b' }, { ...alpha, grade: '6b', ascentCount: 2 }]) {
      expect(rebaseSectorPatch(counted, { routes: [mine, bravo, charlie] }, latest)).toEqual({
        ok: true,
        patch: { routes: [{ ...alpha, grade: '6b', ascentCount: 3 }, bravo, charlie] },
      });
    }
  });

  it('reports a route that one side deleted and the other changed', () => {
    const theyDeleted = sector([bravo, charlie], { version: 2 });
    const theyChanged = sector([{ ...alpha, grade: '7a' }, bravo, charlie], { version: 2 });

    expect(rebaseSectorPatch(base, { routes: [{ ...alpha, grade: '6b' }, bravo, charlie] }, theyDeleted))
      .toEqual({ ok: false, conflicts: [{ field: 'routes', subject: 'the route "alpha"', detail: 'deleted' }] });
    expect(rebaseSectorPatch(base, { routes: [bravo, charlie] }, theyChanged))
      .toEqual({ ok: false, conflicts: [{ field: 'routes', subject: 'the route "alpha"' }] });
    expect(rebaseSectorPatch(base, { routes: [bravo, charlie] }, theyChanged, { preferMine: true }))
      .toEqual({ ok: true, patch: { routes: [bravo, charlie] } });
  });

  it('drops a deleted route that the other side changed only in what crag-api fills in', () => {
    const counted = sector([{ ...alpha, ascentCount: 2 }, bravo, charlie]);
    const recounted = sector([{ ...alpha, ascentCount: 3 }, bravo, charlie], { version: 2 });
    const renamedRoutes = [{ ...alpha, ascentCount: 2 }, bravo, charlie]
      .map((item) => ({ ...item, sectorName: 'North Wall' }));
    const renamed = sector(renamedRoutes, { name: 'North Wall', version: 2 });
    const theyDeleted = sector([bravo, charlie], { version: 2 });

    expect(rebaseSectorPatch(counted, { routes: [bravo, charlie] }, recounted))
      .toEqual({ ok: true, patch: { routes: [bravo, charlie] } });
    expect(rebaseSectorPatch(counted, { routes: [bravo, charlie] }, renamed))
      .toEqual({ ok: true, patch: { routes: renamedRoutes.slice(1) } });
    expect(rebaseSectorPatch(counted, { routes: [{ ...alpha, ascentCount: 3 }, bravo, charlie] }, theyDeleted))
      .toEqual({ ok: true, patch: { routes: [bravo, charlie] } });
  });

  it('drops a route both deleted, or one deleted and the other left alone', () => {
    const latest = sector([alpha, charlie], { version: 2 });

    const result = rebaseSectorPatch(base, { routes: [bravo, { ...charlie, grade: '5c' }] }, latest);

    expect(result).toEqual({ ok: true, patch: { routes: [{ ...charlie, grade: '5c' }] } });
  });

  it('keeps routes both sides added, each after the route it followed', () => {
    const delta = route('delta');
    const echo = route('echo');
    const latest = sector([alpha, delta, bravo, charlie], { version: 2 });

    const result = rebaseSectorPatch(base, { routes: [alpha, bravo, charlie, echo] }, latest);

    expect(result).toEqual({ ok: true, patch: { routes: [alpha, delta, bravo, charlie, echo] } });
  });

  it('keeps my new order with their edit, and reports two different orders', () => {
    const edited = sector([alpha, { ...bravo, grade: '7a' }, charlie], { version: 2 });
    const reordered = sector([bravo, alpha, charlie], { version: 2 });
    const mine = { routes: [charlie, alpha, bravo] };

    expect(rebaseSectorPatch(base, mine, edited)).toEqual({
      ok: true,
      patch: { routes: [charlie, alpha, { ...bravo, grade: '7a' }] },
    });
    expect(rebaseSectorPatch(base, mine, reordered)).toEqual({
      ok: false,
      conflicts: [{ field: 'routes', subject: 'the route order' }],
    });
  });

  it('numbers again the routes of a topo where both drew a new line', () => {
    const start = sector([{ ...alpha, images: [drawn(0)] }, bravo, charlie]);
    const latest = sector([{ ...alpha, images: [drawn(0)] }, { ...bravo, images: [drawn(1)] }, charlie], { version: 2 });

    const result = rebaseSectorPatch(start, {
      routes: [{ ...alpha, images: [drawn(0)] }, bravo, { ...charlie, images: [drawn(1)] }],
    }, latest);

    expect(result).toEqual({
      ok: true,
      patch: {
        routes: [
          { ...alpha, images: [drawn(0)] },
          { ...bravo, images: [drawn(1)] },
          { ...charlie, images: [drawn(2)] },
        ],
      },
    });
  });

  it('keeps their line on one topo and mine on another for the same route', () => {
    const latest = sector([{ ...alpha, images: [drawn(0)] }, bravo, charlie], { version: 2 });

    const result = rebaseSectorPatch(base, {
      routes: [{ ...alpha, images: [drawn(0, OTHER_TOPO)] }, bravo, charlie],
    }, latest);

    expect(result).toEqual({
      ok: true,
      patch: { routes: [{ ...alpha, images: [drawn(0), drawn(0, OTHER_TOPO)] }, bravo, charlie] },
    });
  });

  it('drops my line on a topo they deleted', () => {
    const latest = sector([alpha, bravo, charlie], { version: 2, images: [{ imageFile: TOPO }] });

    const result = rebaseSectorPatch(base, {
      routes: [{ ...alpha, images: [drawn(0, OTHER_TOPO)] }, bravo, charlie],
    }, latest);

    expect(result).toEqual({ ok: true, patch: { routes: [alpha, bravo, charlie] } });
  });

  it('takes a route this person added in an earlier save as theirs, not as a conflict', () => {
    const delta = route('delta');
    const latest = sector([alpha, bravo, charlie, delta], { version: 2 });

    const result = rebaseSectorPatch(base, {
      routes: [alpha, bravo, charlie, { ...delta, images: [drawn(0)] }],
    }, latest);

    expect(result).toEqual({
      ok: true,
      patch: { routes: [alpha, bravo, charlie, { ...delta, images: [drawn(0)] }] },
    });
  });
});

describe('rebaseSectorPatch sector fields', () => {
  const detailed = sector([alpha], { season: 'Summer', altitude: '1200' });

  it('keeps their change of one detail and my clearing of another', () => {
    const latest = { ...detailed, altitude: '1300', version: 2 };

    expect(rebaseSectorPatch(detailed, { season: null }, latest)).toEqual({ ok: true, patch: { season: null } });
    expect(rebaseSectorPatch(detailed, { name: 'North Wall' }, latest))
      .toEqual({ ok: true, patch: { name: 'North Wall' } });
  });

  it('reports a detail both changed', () => {
    const latest = { ...detailed, altitude: '1300', version: 2 };

    expect(rebaseSectorPatch(detailed, { altitude: '1250' }, latest)).toEqual({
      ok: false,
      conflicts: [{ field: 'altitude', subject: 'the sector details', detail: 'altitude' }],
    });
  });

  it('keeps a topo they added next to the one I added', () => {
    const latest = { ...base, images: [...base.images, { imageFile: 'theirs.jpg' }], version: 2 };

    const result = rebaseSectorPatch(base, { images: [...base.images, { imageFile: 'mine.jpg' }] }, latest);

    expect(result).toEqual({
      ok: true,
      patch: { images: [...base.images, { imageFile: 'theirs.jpg' }, { imageFile: 'mine.jpg' }] },
    });
  });
});

describe('rebaseCragPatch', () => {
  const access: DescriptionSection = { subheader: 'Access', paragraphs: ['Walk in'] };
  const rock: DescriptionSection = { subheader: 'Rock', paragraphs: ['Limestone'] };
  const cover: CragImage = { imageFile: 'a.webp', type: 'title' };
  const plain: CragImage = { imageFile: 'b.webp' };
  const crag = {
    description: [access, rock],
    markers: [],
    images: [cover, plain],
  };

  it('keeps their edit of one section and mine of another', () => {
    const latest = { ...crag, description: [access, { ...rock, paragraphs: ['Granite'] }] };

    const result = rebaseCragPatch(crag, { description: [{ ...access, paragraphs: ['Bus'] }, rock] }, latest);

    expect(result).toEqual({
      ok: true,
      patch: { description: [{ ...access, paragraphs: ['Bus'] }, { ...rock, paragraphs: ['Granite'] }] },
    });
  });

  it('reports a section both changed', () => {
    const latest = { ...crag, description: [{ ...access, paragraphs: ['Taxi'] }, rock] };

    expect(rebaseCragPatch(crag, { description: [{ ...access, paragraphs: ['Bus'] }, rock] }, latest)).toEqual({
      ok: false,
      conflicts: [{ field: 'description', subject: 'the description section "Access"' }],
    });
  });

  it('keeps once a section that my earlier save added, and both of two different new ones', () => {
    const parking: DescriptionSection = { subheader: 'Parking', paragraphs: ['By the bridge'] };
    const camping: DescriptionSection = { subheader: 'Camping', paragraphs: ['Near the river'] };
    const latest = { ...crag, description: [access, rock, parking] };

    expect(rebaseCragPatch(crag, { description: [access, rock, parking] }, latest)).toEqual({
      ok: true,
      patch: { description: [access, rock, parking] },
    });
    expect(rebaseCragPatch(crag, { description: [access, rock, camping] }, latest)).toEqual({
      ok: true,
      patch: { description: [access, rock, parking, camping] },
    });
  });

  it('keeps their photo while I change the description', () => {
    const latest = { ...crag, images: [cover, plain, { imageFile: 'c.webp' }] };

    expect(rebaseCragPatch(crag, { description: [access] }, latest)).toEqual({
      ok: true,
      patch: { description: [access] },
    });
    expect(rebaseCragPatch(crag, { images: [cover] }, latest)).toEqual({
      ok: true,
      patch: { images: [cover, { imageFile: 'c.webp' }] },
    });
  });

  it('reports photos that both added and that do not fit together, even when asked to keep mine', () => {
    const photo = (name: string): CragImage => ({ imageFile: `${name}.webp` });
    const start = { ...crag, images: Array.from({ length: MAX_CRAG_IMAGES - 2 }, (_, index) => photo(`p${index}`)) };
    const latest = { ...start, images: [...start.images, photo('theirs1'), photo('theirs2')] };
    const mine = { images: [...start.images, photo('mine')] };
    const conflict = { field: 'images', subject: 'the photos', detail: `over ${MAX_CRAG_IMAGES} in all` };

    expect(rebaseCragPatch(start, mine, latest)).toEqual({ ok: false, conflicts: [conflict] });
    expect(rebaseCragPatch(start, mine, latest, { preferMine: true })).toEqual({ ok: false, conflicts: [conflict] });
  });

  it('reports two new covers, and keeps mine when asked', () => {
    const latest = { ...crag, images: [{ imageFile: 'a.webp' }, { imageFile: 'b.webp', type: 'title' as const }] };
    const mine = { images: [{ imageFile: 'a.webp' }, plain, { imageFile: 'c.webp', type: 'title' as const }] };

    expect(rebaseCragPatch(crag, mine, latest)).toEqual({
      ok: false,
      conflicts: [{ field: 'images', subject: 'the photos', detail: 'cover' }],
    });
    expect(rebaseCragPatch(crag, mine, latest, { preferMine: true })).toEqual({
      ok: true,
      patch: { images: [{ imageFile: 'a.webp' }, { imageFile: 'b.webp' }, { imageFile: 'c.webp', type: 'title' }] },
    });
  });
});

describe('rebaseCragSettings', () => {
  it('keeps their published setting and my new name', () => {
    const start = { name: 'Roshka', published: false, country: 'GE' };

    expect(rebaseCragSettings(start, { name: 'Roshka Valley' }, { ...start, published: true }))
      .toEqual({ ok: true, patch: { name: 'Roshka Valley' } });
    expect(rebaseCragSettings(start, { published: true }, { ...start, published: false, name: 'Other' }))
      .toEqual({ ok: true, patch: { published: true } });
  });
});

describe('describeConflicts', () => {
  it('names each thing once, with what of it both changed', () => {
    expect(describeConflicts([
      { field: 'routes', subject: 'the route "Classic"', detail: 'grade' },
      { field: 'routes', subject: 'the route "Classic"', detail: 'topo line' },
      { field: 'routes', subject: 'the route order' },
      { field: 'name', subject: 'the sector name' },
    ])).toBe('the route "Classic" (grade, topo line), the route order and the sector name');
  });
});
