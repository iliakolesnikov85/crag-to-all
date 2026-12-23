import { PROFILE_NAME_MAX_LENGTH } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import { HttpError } from './errors';
import {
  parseAscentWrite,
  parseCragContentPatch,
  parseCragId,
  parseCragSettingsPatch,
  parseCreateCrag,
  parseObjectId,
  parseProfileWrite,
  parseRouteCommentWrite,
  parseRouteFeedQuery,
  parseRouteId,
  parseSectorPatch,
  parseSectorWrite,
} from './validate';

describe('validate', () => {
  it('requires an explicit lowercase id and defaults source to explorer', () => {
    expect(parseCreateCrag({ id: ' roshka-valley ', name: 'Roshka Valley' })).toEqual({
      name: 'Roshka Valley',
      cragId: 'roshka-valley',
      source: 'explorer',
      country: 'GE',
    });
    for (const body of [
      { name: 'Roshka Valley' },
      { id: 'Roshka', name: 'Roshka' },
      { cragId: 'roshka', name: 'Roshka' },
      { id: 'roshka', name: 'Roshka', externalId: '35366' },
      { id: 'roshka', name: 'Roshka', source: 'external' },
    ]) {
      try {
        parseCreateCrag(body);
        throw new Error('expected parseCreateCrag to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).status).toBe(400);
      }
    }
    expect(parseCreateCrag({
      id: 'roshka',
      name: 'Roshka',
      source: 'external',
      externalId: ' 35366 ',
    })).toEqual({
      name: 'Roshka',
      cragId: 'roshka',
      source: 'external',
      externalId: '35366',
      country: 'GE',
    });
    try {
      parseCreateCrag({ id: 'Roshka', name: 'Roshka' });
      throw new Error('expected parseCreateCrag to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).message).toBe(
        'id: id must be a lowercase slug (letters, digits, hyphens)',
      );
    }
  });

  it.each(['admin', 'about', 'assets', 'flags', 'images', 'me'])(
    'rejects the reserved crag id %s, which a crag page at /{id} would hide',
    (id) => {
      try {
        parseCreateCrag({ id, name: 'Reserved' });
        throw new Error('expected parseCreateCrag to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).status).toBe(400);
        expect((error as HttpError).message).toBe('id: id is reserved');
      }
    },
  );

  it.each(['admin', 'about', 'assets', 'flags', 'images', 'me'])(
    'still accepts the reserved id %s on an existing crag route',
    (id) => {
      expect(parseCragId(id)).toBe(id);
    },
  );

  it('rejects opentopoTilePack on a crag patch', () => {
    const bodies = [
      () => parseCragContentPatch({
        version: 1,
        description: [],
        opentopoTilePack: null,
      }),
      () => parseCragSettingsPatch({
        version: 1,
        name: 'Roshka',
        opentopoTilePack: null,
      }),
    ];
    for (const parse of bodies) {
      try {
        parse();
        throw new Error('expected the crag patch parser to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).status).toBe(400);
      }
    }
  });

  it('lowercases an explicit cragId', () => {
    expect(parseCragId('Roshka')).toBe('roshka');
  });

  it('rejects a PATCH that only sends version', () => {
    for (const parse of [parseCragContentPatch, parseCragSettingsPatch]) {
      try {
        parse({ version: 1 });
        throw new Error('expected the crag patch parser to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).status).toBe(400);
      }
    }
  });

  it('keeps name and published off the content patch', () => {
    expect(parseCragContentPatch({
      version: 1,
      description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    })).toEqual({
      version: 1,
      description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    });
    try {
      parseCragContentPatch({ version: 1, name: 'Roshka', published: true });
      throw new Error('expected parseCragContentPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });

  it('stores only safe description HTML and drops paragraphs left empty', () => {
    expect(parseCragContentPatch({
      version: 1,
      description: [{
        subheader: 'Access',
        paragraphs: [
          '<p onclick="steal()"><b>Park</b> <img src=x onerror="steal()"><a href="javascript:steal()">here</a>.</p>',
          '<script>steal()</script>',
          '<a href="https://example.com" target="_blank">Map</a>',
        ],
      }],
    })).toEqual({
      version: 1,
      description: [{
        subheader: 'Access',
        paragraphs: ['<p><b>Park</b> here</a>.</p>', '<a href="https://example.com">Map</a>'],
      }],
    });
  });

  it('applies the description length cap after escaping', () => {
    try {
      parseCragContentPatch({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['a <'.repeat(6_000)] }],
      });
      throw new Error('expected parseCragContentPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });

  it('defaults a missing country to Georgia and stores an explicit code', () => {
    expect(parseCreateCrag({ id: 'roshka', name: 'Roshka', country: ' fr ' })).toEqual({
      name: 'Roshka',
      cragId: 'roshka',
      source: 'explorer',
      country: 'FR',
    });
    expect(parseCragSettingsPatch({ version: 3, country: 'ge' })).toEqual({
      version: 3,
      country: 'GE',
    });
    try {
      parseCreateCrag({ id: 'roshka', name: 'Roshka', country: 'ZZ' });
      throw new Error('expected parseCreateCrag to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
      expect((error as HttpError).message).toBe(
        'country: Country must be an ISO 3166-1 alpha-2 code',
      );
    }
  });

  it('keeps description off the settings patch', () => {
    expect(parseCragSettingsPatch({ version: 2, name: ' Roshka ', published: false })).toEqual({
      version: 2,
      name: 'Roshka',
      published: false,
    });
    try {
      parseCragSettingsPatch({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
      throw new Error('expected parseCragSettingsPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });

  it('defaults sector geo to null and assigns route ids', () => {
    const sector = parseSectorWrite({
      name: 'Main Wall',
      routes: [{ name: 'Classic', grade: '6a' }],
    });
    expect(sector.geo).toBeNull();
    expect(sector.routes[0]?.id).toEqual(expect.any(String));
    expect(sector.routes[0]?.sectorName).toBe('Main Wall');
  });

  it('keeps route sector names aligned with the sector name', () => {
    const sector = parseSectorWrite({
      name: 'Main Wall',
      routes: [{ name: 'Classic', grade: '6a', sectorName: 'Cave' }],
    });
    expect(sector.routes[0]?.sectorName).toBe('Main Wall');
  });

  it('parses a sector coordinate patch and rejects latitudes outside range', () => {
    expect(parseSectorPatch({ version: 1, geo: { lat: 42.5, lon: 45.2 } })).toEqual({
      version: 1,
      geo: { lat: 42.5, lon: 45.2 },
    });
    try {
      parseSectorPatch({ version: 1, geo: { lat: 91, lon: 0 } });
      throw new Error('expected parseSectorPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });

  it('parses a sector name patch and rejects a body with only a version', () => {
    expect(parseSectorPatch({ version: 2, name: ' North Wall ' })).toEqual({
      version: 2,
      name: 'North Wall',
    });
    try {
      parseSectorPatch({ version: 1 });
      throw new Error('expected parseSectorPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
      expect((error as HttpError).message).toBe(
        'PATCH body must include at least one sector field besides version',
      );
    }
    expect(parseSectorPatch({ version: 1, name: 'Loaf 6*(^&%&$^%' })).toEqual({
      version: 1,
      name: 'Loaf 6*(^&%&$^%',
    });
  });

  it('parses sector detail fields and null clears', () => {
    expect(parseSectorPatch({
      version: 3,
      altitude: ' 2000m ',
      approachTime: '30min',
      season: 'Apr; Jun; Aug - Oct',
      orientation: 'N, NW,',
      timeInSun: '02:30 -',
    })).toEqual({
      version: 3,
      altitude: '2000m',
      approachTime: '30min',
      season: 'Apr; Jun; Aug - Oct',
      orientation: 'N, NW,',
      timeInSun: '02:30 -',
    });
    expect(parseSectorPatch({ version: 4, season: null, timeInSun: null })).toEqual({
      version: 4,
      season: null,
      timeInSun: null,
    });
    try {
      parseSectorPatch({ version: 1, altitude: '   ' });
      throw new Error('expected parseSectorPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });

  it('parses a routes patch, assigns ids, and keeps an empty grade and a duplicate name', () => {
    const parsed = parseSectorPatch({
      version: 2,
      routes: [{ id: 'route-1', name: ' Classic ', grade: '6A', height: 5, type: 'Boulder', tags: ['Crimpers'] }],
    });
    expect(parsed.routes).toEqual([
      expect.objectContaining({
        id: 'route-1',
        name: 'Classic',
        grade: '6A',
        height: 5,
        type: 'Boulder',
        tags: ['Crimpers'],
        description: '',
      }),
    ]);

    const created = parseSectorPatch({
      version: 1,
      routes: [{ name: 'Direct', grade: '7A' }],
    });
    expect(created.routes?.[0]?.id).toEqual(expect.any(String));

    const kept = parseSectorPatch({
      version: 1,
      routes: [
        { name: 'Classic', grade: '6A' },
        { name: ' classic ', grade: '' },
        { name: 'Ungraded' },
      ],
    });
    expect(kept.routes?.map((route) => ({ name: route.name, grade: route.grade }))).toEqual([
      { name: 'Classic', grade: '6A' },
      { name: 'classic', grade: '' },
      { name: 'Ungraded', grade: '' },
    ]);

    const typed = parseSectorPatch({
      version: 1,
      routes: [
        { name: 'Classic', grade: '6A', type: '' },
        { name: 'Direct', grade: '7A', type: null },
        { name: 'Arete', grade: '6B', type: '   ' },
        { name: 'Sporty', grade: '6C', type: 'Sport' },
      ],
    });
    expect(typed.routes?.map((route) => route.type)).toEqual([undefined, undefined, undefined, 'Sport']);

    expect(parseSectorPatch({
      version: 2,
      images: [
        { imageFile: ' b.jpg ' },
        { imageFile: 'a.jpg' },
      ],
    })).toEqual({
      version: 2,
      images: [
        { imageFile: 'b.jpg' },
        { imageFile: 'a.jpg' },
      ],
    });

    const withLine = parseSectorPatch({
      version: 2,
      routes: [{
        name: 'Classic',
        images: [{
          imageFile: 'b.jpg',
          routeIndex: 0,
          line: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
        }],
      }],
    });
    expect(withLine.routes?.[0]?.images).toEqual([{
      imageFile: 'b.jpg',
      routeIndex: 0,
      line: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
    }]);

    try {
      parseSectorPatch({
        version: 1,
        routes: [{ name: 'Classic', grade: '6A', height: 0 }],
      });
      throw new Error('expected parseSectorPatch to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });
});

describe('ascent and comment parsers', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const day = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

  function rejection(parse: () => unknown): string {
    try {
      parse();
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
      return String((error as HttpError).payload.message);
    }
    throw new Error('expected the parser to throw');
  }

  it('keeps what the climber gave and drops blanks and nulls', () => {
    expect(parseAscentWrite({
      date: ' 2026-06-01 ',
      type: 'redpoint',
      tries: 3,
      gradeOpinion: ' 7a ',
      rating: 0,
      comment: ' Wet start ',
    })).toEqual({ date: '2026-06-01', type: 'redpoint', tries: 3, gradeOpinion: '7a', rating: 0, comment: 'Wet start' });
    const bare = parseAscentWrite({ date: '2026-06-01', type: 'flash', tries: null, gradeOpinion: ' ', rating: null, comment: '' });
    expect(bare).toEqual({ date: '2026-06-01', type: 'flash' });
    expect(Object.keys(bare)).toEqual(['date', 'type']);
  });

  it('allows tries on a redpoint only, from two', () => {
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'flash', tries: 2 }))).toMatch(/^tries: only a redpoint/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'onsight', tries: 2 }))).toMatch(/^tries:/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'redpoint', tries: 1 }))).toMatch(/^tries:/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'redpoint', tries: 2.5 }))).toMatch(/^tries:/);
  });

  it('takes a real calendar day, no later than tomorrow in UTC', () => {
    expect(parseAscentWrite({ date: day(1), type: 'onsight' }).date).toBe(day(1));
    expect(parseAscentWrite({ date: '1900-01-01', type: 'onsight' }).date).toBe('1900-01-01');
    for (const date of ['2026-02-31', '2026-13-01', '2026-6-1', '2026-06-01T10:00:00Z', 'yesterday', day(3), '1899-12-31']) {
      expect(rejection(() => parseAscentWrite({ date, type: 'onsight' }))).toMatch(/^date:/);
    }
  });

  it('rejects a rating off the 0 to 3 whole-star scale, an unknown type, and unknown fields', () => {
    for (const rating of [-1, 4, 1.5]) {
      expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'flash', rating }))).toMatch(/^rating:/);
    }
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'toprope' }))).toMatch(/^type:/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01' }))).toMatch(/^type:/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'flash', routeId: 'r1' }))).toMatch(/routeId/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'flash', gradeOpinion: 'x'.repeat(33) }))).toMatch(/^gradeOpinion:/);
    expect(rejection(() => parseAscentWrite({ date: '2026-06-01', type: 'flash', comment: 'x'.repeat(2001) }))).toMatch(/^comment:/);
  });

  it('takes a trimmed comment that is not blank', () => {
    expect(parseRouteCommentWrite({ comment: ' Loose block on the right ' })).toEqual({ comment: 'Loose block on the right' });
    expect(rejection(() => parseRouteCommentWrite({ comment: '   ' }))).toMatch(/^comment:/);
    expect(rejection(() => parseRouteCommentWrite({ comment: 'x'.repeat(2001) }))).toMatch(/^comment:/);
    expect(rejection(() => parseRouteCommentWrite({ comment: 'ok', uid: 'someone' }))).toMatch(/uid/);
  });

  it('takes a trimmed profile name, and null for a blank one', () => {
    expect(parseProfileWrite({ name: '  Ada Lovelace ' })).toEqual({ name: 'Ada Lovelace' });
    expect(parseProfileWrite({ name: '   ' })).toEqual({ name: null });
    expect(parseProfileWrite({ name: null })).toEqual({ name: null });
    expect(parseProfileWrite({ name: 'x'.repeat(PROFILE_NAME_MAX_LENGTH) }).name).toHaveLength(PROFILE_NAME_MAX_LENGTH);
    expect(rejection(() => parseProfileWrite({ name: 'x'.repeat(PROFILE_NAME_MAX_LENGTH + 1) }))).toMatch(/^name:/);
    expect(rejection(() => parseProfileWrite({}))).toMatch(/^name:/);
    expect(rejection(() => parseProfileWrite({ name: 'Ada', photoUrl: 'x' }))).toMatch(/photoUrl/);
  });

  it('takes ids as the API returns them', () => {
    expect(parseObjectId('65a1b2c3d4e5f60718293a4b').toHexString()).toBe('65a1b2c3d4e5f60718293a4b');
    for (const id of ['abc', '65A1B2C3D4E5F60718293A4B', '65a1b2c3d4e5f60718293a4bz']) {
      rejection(() => parseObjectId(id));
    }
    expect(parseRouteId(' r1 ')).toBe('r1');
    rejection(() => parseRouteId('x'.repeat(129)));
  });

  it('reads a route feed query, the comments\' first page by default', () => {
    expect(parseRouteFeedQuery({})).toEqual({ filter: 'comments', limit: 20 });
    const cursor = '2026-12-05_1764928800000_65a1b2c3d4e5f60718293a4b';
    expect(parseRouteFeedQuery({ filter: 'all', cursor, limit: '50' })).toEqual({ filter: 'all', cursor, limit: 50 });
    expect(rejection(() => parseRouteFeedQuery({ filter: 'mine' }))).toMatch(/^filter:/);
    expect(rejection(() => parseRouteFeedQuery({ limit: '51' }))).toMatch(/^limit:/);
    expect(rejection(() => parseRouteFeedQuery({ cursor: '1764928800000_65a1b2c3d4e5f60718293a4b' }))).toMatch(/^cursor:/);
    expect(rejection(() => parseRouteFeedQuery({ page: '2' }))).toMatch(/page/);
  });
});
