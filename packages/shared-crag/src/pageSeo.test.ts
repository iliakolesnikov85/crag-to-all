import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildCragSeo, buildRouteSeo, buildSectorSeo, trimToWord } from './pageSeo';
import type { Route, RouteType } from './types';

function route(name: string, grade: string, type?: RouteType): Route {
  return {
    id: name.toLowerCase(),
    name,
    grade,
    sectorName: 'Boulders',
    description: '',
    tags: [],
    images: [],
    ...(type ? { type } : {}),
  };
}

function sector(routes: Route[], extra: { altitude?: string; season?: string } = {}) {
  return { name: 'Boulders', routes, ...extra };
}

describe('buildRouteSeo', () => {
  const describeRoute = (item: Route) => buildRouteSeo('Roshka', { name: 'Boulders' }, item);

  it('names the route type and leaves out an unknown grade', () => {
    expect(describeRoute(route('Arete', '7a', 'Sport')).description).toBe(
      'Arete is a 7a sport route at Boulders, Roshka.',
    );
    expect(describeRoute(route('Mystery', '?', 'Boulder')).description).toBe(
      'Mystery is a boulder problem at Boulders, Roshka.',
    );
    expect(describeRoute(route('Plain', '6B')).description).toBe(
      'Plain is a 6B route at Boulders, Roshka.',
    );
    expect(describeRoute(route('Eight', '8A', 'Boulder')).description).toBe(
      'Eight is an 8A boulder problem at Boulders, Roshka.',
    );
  });

  it('adds the description and the tags when they fit', () => {
    const item = {
      ...route('Classic', '6A', 'Boulder'),
      description: 'Nice crimps. Sit start',
      tags: ['Crimpers', 'Slab'],
    };
    const { title, description } = describeRoute(item);

    expect(title).toBe('Classic - Boulders | Roshka Climbing');
    expect(description).toBe(
      'Classic is a 6A boulder problem at Boulders, Roshka. Nice crimps. Sit start. Features: Crimpers, Slab.',
    );
  });

  it('keeps the first sentence of a long description whole, and drops what does not fit', () => {
    const first = 'Start on the left crimp, traverse right along the lip to the big ledge, '
      + 'then rock over and mantel onto the slab.';
    const item = {
      ...route('Classic', '6A', 'Boulder'),
      description: `${first} Descend on the north side.`,
      tags: ['Crimpers'],
    };
    const { description } = describeRoute(item);

    expect(description).toBe(`Classic is a 6A boulder problem at Boulders, Roshka. ${first}`);
    expect(description.length).toBeGreaterThan(160);
  });

  it('splits a description with no capitals when it does not fit after the route name', () => {
    const item = {
      ...route('Classic', '6A', 'Boulder'),
      // Shorter than 160 on its own, but not after "Classic is a 6A boulder problem ...".
      description: 'sit start on the jug. move left to the crimp. '
        + 'top out over the bulge carefully, the landing is bad. bring two pads and a spotter.',
    };
    const { description } = describeRoute(item);

    expect(description).toBe(
      'Classic is a 6A boulder problem at Boulders, Roshka. sit start on the jug. '
        + 'move left to the crimp. top out over the bulge carefully, the landing is bad.',
    );
    expect(description.length).toBeLessThanOrEqual(160);
  });

  it('does not end the first sentence at an abbreviation', () => {
    const first = "Start at St. George's crack, traverse right along the lip to the big ledge, "
      + 'then rock over and mantel onto the slab.';
    const item = {
      ...route('Classic', '6A', 'Boulder'),
      description: `${first} Descend on the north side.`,
    };

    expect(describeRoute(item).description).toBe(
      `Classic is a 6A boulder problem at Boulders, Roshka. ${first}`,
    );
  });
});

describe('buildSectorSeo', () => {
  it('describes a sector with ranked grades per route type', () => {
    const { title, description } = buildSectorSeo('Roshka', sector([
      route('Hard', '7C', 'Boulder'),
      route('Slab', '6b', 'Sport'),
      route('Easy', '4', 'Boulder'),
      route('Unknown', '?', 'Boulder'),
      route('Old', '5c'),
    ]));

    expect(title).toBe('Boulders Sector - Roshka Climbing Guide');
    expect(description).toBe(
      'Boulders sector at Roshka. 3 boulder problems, 1 sport route and 1 other route. '
      + 'Grades: boulder problems 4 to 7C, sport routes 6b.',
    );
  });

  it('adds altitude and season, and says nothing about routes it does not have', () => {
    const { description } = buildSectorSeo('Roshka', sector([], {
      altitude: '2500m',
      season: 'June to October',
    }));

    expect(description).toBe(
      'Boulders sector at Roshka. Located at 2500m altitude. Best season: June to October.',
    );
  });
});

describe('buildCragSeo', () => {
  it('names the discipline, country, counts, grades, and excerpt', () => {
    const { title, description } = buildCragSeo({
      cragName: 'Roshka',
      country: 'GE',
      description: 'Granite in the Caucasus.',
      routeStats: {
        routeCount: 40,
        typeCounts: { Boulder: 40 },
        gradeRanges: [{ type: 'Boulder', min: '6A', max: '7B' }],
      },
    });

    expect(title).toBe('Roshka Climbing Guide');
    expect(description).toBe(
      'Free climbing guide for Roshka, Georgia. 40 boulder problems. '
      + 'Grades: boulder problems 6A to 7B. Granite in the Caucasus.',
    );
  });

  it('describes a crag the refresh has not reached without counts', () => {
    expect(buildCragSeo({ cragName: 'NewCrag' }).description).toBe(
      'Free climbing guide for NewCrag.',
    );
    expect(buildCragSeo({
      cragName: 'Empty',
      routeStats: { routeCount: 0, typeCounts: {} },
    }).description).toBe('Free climbing guide for Empty.');
  });

  it('keeps the first sentence of the crag text whole, even past 160 characters', () => {
    const first = 'Nestled in the scenic mountains near the stunning Abudelauri Lakes, '
      + 'this new bouldering crag offers a range of problems for every level.';
    const { description } = buildCragSeo({
      cragName: 'Roshka',
      country: 'GE',
      description: `${first} The approach takes two hours.`,
    });

    expect(description).toBe(`Free climbing guide for Roshka, Georgia. ${first}`);
    expect(description.length).toBeGreaterThan(160);
  });

  it('adds more sentences of the crag text while they fit, and stops at the first that does not', () => {
    const { description } = buildCragSeo({
      cragName: 'Roshka',
      description: 'Granite boulders. Short walk. Camping by the lakes is allowed and free for everybody, '
        + 'as long as you take every piece of rubbish home. Bring a pad.',
    });

    expect(description).toBe('Free climbing guide for Roshka. Granite boulders. Short walk.');
  });

  it('keeps a quote or bracket after an end mark with its sentence, and does not split before a lowercase word', () => {
    const { description } = buildCragSeo({
      cragName: 'Roshka',
      description: 'Locals call it "the wall." Approx. two hours up (steep.) Worth it?! 3 sectors',
    });

    expect(description).toBe(
      'Free climbing guide for Roshka. Locals call it "the wall." Approx. two hours up (steep.) Worth it?! 3 sectors.',
    );
  });

  it('does not end a sentence at an abbreviation, an initial, or a list number', () => {
    // The counts and grades fill the 160 characters, so only the first sentence of the text goes in.
    const kazbegi = (text: string) => buildCragSeo({
      cragName: 'Kazbegi',
      country: 'GE',
      description: text,
      routeStats: {
        routeCount: 40,
        typeCounts: { Boulder: 30, Sport: 10 },
        gradeRanges: [
          { type: 'Boulder', min: '4', max: '7C' },
          { type: 'Sport', min: '5c', max: '7a' },
        ],
      },
    }).description;
    const stats = 'Free climbing guide for Kazbegi, Georgia. 30 boulder problems and 10 sport routes. '
      + 'Grades: boulder problems 4 to 7C, sport routes 5c to 7a.';

    expect(kazbegi('Park near Mt. Kazbek and walk for two hours. Camp by the river.'))
      .toBe(`${stats} Park near Mt. Kazbek and walk for two hours.`);
    expect(kazbegi('The approach takes approx. 20 min from the road. Camp by the river.'))
      .toBe(`${stats} The approach takes approx. 20 min from the road.`);
    expect(kazbegi('Camp at ca. 2500m by the lake. Bring water.'))
      .toBe(`${stats} Camp at ca. 2500m by the lake.`);
    expect(kazbegi('Bolted by J. Smith in 2015. Bring water.'))
      .toBe(`${stats} Bolted by J. Smith in 2015.`);
    expect(kazbegi('1. Park at the bridge. 2. Follow the river.'))
      .toBe(`${stats} 1. Park at the bridge.`);
    expect(kazbegi('FA: J. R. Smith in 2015. Bring water.'))
      .toBe(`${stats} FA: J. R. Smith in 2015.`);
    expect(kazbegi('Start at boulder No. 5 by the lake. Bring water.'))
      .toBe(`${stats} Start at boulder No. 5 by the lake.`);

    // "No" not followed by a number is the word, and ends the sentence.
    expect(kazbegi('Water: no. Camping is allowed near the lake, but please take all rubbish home.'))
      .toBe(`${stats} Water: no.`);
    expect(kazbegi('Is there shade? No. Bring a hat.'))
      .toBe(`${stats} Is there shade? No.`);
  });

  it('ends a sentence at a sector letter, a number, or a unit', () => {
    // Too long to fit after any of the first sentences below, so only a first sentence that ends
    // in the right place leaves it out.
    const rest = 'The approach takes two hours along the river and is quite steep in places, '
      + 'so bring plenty of water, good shoes, and a headlamp for the walk back. Camping is free.';
    expect(buildCragSeo({
      cragName: 'R',
      description: `The best problems are in sector A. ${rest}`,
    }).description).toBe('Free climbing guide for R. The best problems are in sector A.');
    expect(buildCragSeo({ cragName: 'R', description: `Grades go up to 8. ${rest}` }).description)
      .toBe('Free climbing guide for R. Grades go up to 8.');
    expect(buildCragSeo({ cragName: 'R', description: `The wall is 15 m. ${rest}` }).description)
      .toBe('Free climbing guide for R. The wall is 15 m.');
    expect(buildCragSeo({ cragName: 'R', description: `Problems are in sectors A and B. ${rest}` }).description)
      .toBe('Free climbing guide for R. Problems are in sectors A and B.');
  });

  it('splits a long text whose sentences do not start with a capital', () => {
    const lower = 'nice crimps on the left side of the boulder. sit start from the jug. '
      + 'bring two pads because the landing is rocky. the top out is easy. '
      + 'the descent is on the back side. please take your rubbish home.';
    expect(buildCragSeo({ cragName: 'R', description: lower }).description).toBe(
      'Free climbing guide for R. nice crimps on the left side of the boulder. '
        + 'sit start from the jug. bring two pads because the landing is rocky.',
    );

    const sentence = 'ბოლდერები ტბასთან ახლოს არის. ';
    const { description } = buildCragSeo({ cragName: 'R', description: sentence.repeat(10) });
    expect(description).toBe(`Free climbing guide for R. ${sentence.repeat(4).trim()}`);
  });

  it('splits a short text with no capitals when it does not fit after the counts and grades', () => {
    const { description } = buildCragSeo({
      cragName: 'Kazbegi',
      country: 'GE',
      // Shorter than 160 on its own, but only its first sentence has to go in after the stats.
      description: 'ბოლდერები ტბასთან ახლოს არის. მისასვლელი გზა ორი საათია. კემპინგი უფასოა. წაიღეთ წყალი და ქუდი.',
      routeStats: {
        routeCount: 40,
        typeCounts: { Boulder: 30, Sport: 10 },
        gradeRanges: [
          { type: 'Boulder', min: '4', max: '7C' },
          { type: 'Sport', min: '5c', max: '7a' },
        ],
      },
    });

    expect(description).toBe(
      'Free climbing guide for Kazbegi, Georgia. 30 boulder problems and 10 sport routes. '
        + 'Grades: boulder problems 4 to 7C, sport routes 5c to 7a. ბოლდერები ტბასთან ახლოს არის.',
    );
  });

  it('ends a sentence with one mark, and drops a piece with no words', () => {
    expect(buildCragSeo({ cragName: 'R', description: 'Bring:' }).description)
      .toBe('Free climbing guide for R. Bring.');
    expect(buildCragSeo({ cragName: 'R', description: 'Bring a rope -' }).description)
      .toBe('Free climbing guide for R. Bring a rope.');
    expect(buildCragSeo({ cragName: 'R', description: 'Worth the walk…' }).description)
      .toBe('Free climbing guide for R. Worth the walk…');
    expect(buildCragSeo({ cragName: 'R', description: 'Wait for it… Then send.' }).description)
      .toBe('Free climbing guide for R. Wait for it… Then send.');
    expect(buildCragSeo({ cragName: 'R', description: '.' }).description)
      .toBe('Free climbing guide for R.');
    expect(buildCragSeo({ cragName: 'R', description: '-' }).description)
      .toBe('Free climbing guide for R.');
  });

  it('uses no regex lookbehind in browser code, because Safari before 16.4 throws on it', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const offenders = fs.readdirSync(dir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .filter((name) => /\(\?<[=!]/.test(fs.readFileSync(path.join(dir, name), 'utf8')));

    expect(offenders).toEqual([]);
  });

  it('cuts only text past 300 characters, and marks the cut with an ellipsis', () => {
    const { description } = buildCragSeo({
      cragName: 'Roshka',
      description: 'granite boulders by the lakes '.repeat(20),
    });

    expect(description.startsWith('Free climbing guide for Roshka. granite')).toBe(true);
    expect(description.length).toBeLessThanOrEqual(300);
    expect(description.endsWith('…')).toBe(true);
  });
});

describe('trimToWord', () => {
  it('returns text that already fits', () => {
    expect(trimToWord('Short text.', 160)).toBe('Short text.');
  });

  it('cuts at a word, marks the cut, and never goes over the limit', () => {
    const text = 'word '.repeat(100);
    for (const max of [50, 51, 99, 160]) {
      const cut = trimToWord(text, max);
      expect(cut.length).toBeLessThanOrEqual(max);
      expect(cut.endsWith('word…')).toBe(true);
    }
  });

  it('cuts text with no spaces at the limit', () => {
    const cut = trimToWord('x'.repeat(200), 160);
    expect(cut).toHaveLength(160);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('does not cut an emoji in half', () => {
    // The emoji takes units 158 and 159, so a cut at 159 would keep only its first half.
    const cut = trimToWord(`${'岩'.repeat(158)}🧗${'岩'.repeat(40)}`, 160);
    expect(cut).toBe(`${'岩'.repeat(158)}…`);
  });
});
