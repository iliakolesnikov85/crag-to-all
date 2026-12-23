import { CRAG_DATA_PROTOCOL, type RouteFeedItem } from '@crag-to-all/shared-crag';
import type {
  AscentDocument,
  CragDocument,
  Db,
  RouteCommentDocument,
  SectorDocument,
  StoredRoute,
  UserProfileDocument,
} from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { useApiServer } from '../../test/apiServer';
import type { AuthCaller } from '../../types';

const CLIMBER: AuthCaller = {
  uid: 'climber',
  email: 'climber@example.com',
  emailVerified: true,
  name: 'Clara Climber',
  superadmin: false,
};
const SUPERADMIN: AuthCaller = { uid: 'boss', email: 'boss@example.com', emailVerified: true, superadmin: true };
const UPDATED = new Date('2026-11-01T10:00:00.000Z');
const SNAPSHOT = { name: 'Classic', grade: '6a', sectorName: 'Main Wall', cragName: 'roshka' };

function route(id: string, fields: Partial<StoredRoute> = {}): StoredRoute {
  return { id, name: id, grade: '6a', sectorName: 'Main Wall', description: '', tags: [], images: [], ...fields };
}

/** The driver stores an undefined field as null, so a seed leaves it out. */
function defined<T extends object>(doc: T): T {
  return Object.fromEntries(Object.entries(doc).filter(([, value]) => value !== undefined)) as T;
}

function texts(items: RouteFeedItem[]): string[] {
  return items.map((item) => `${item.kind}:${item.comment ?? '-'}`);
}

describe('route feed routes', () => {
  const server = useApiServer();
  let db!: Db;
  let climber!: Express;
  let superadmin!: Express;

  beforeAll(() => {
    db = server.db;
    climber = server.appFor(CLIMBER);
    superadmin = server.appFor(SUPERADMIN);
  });

  function feed(path: string, app: Express = server.app) {
    return request(app).get(path).set(app === server.app ? {} : { Authorization: 'Bearer any' });
  }

  async function seedCrag(id: string, fields: Partial<CragDocument> = {}): Promise<void> {
    await db.collection<CragDocument>('crags').insertOne({
      _id: id,
      name: id,
      source: 'external',
      protocolVersion: CRAG_DATA_PROTOCOL,
      description: [],
      trails: [],
      markers: [],
      published: true,
      version: 1,
      updatedAt: UPDATED,
      ...fields,
    });
  }

  async function seedSector(id: string, cragId: string, routes: StoredRoute[]): Promise<void> {
    await db.collection<SectorDocument>('sectors').insertOne({
      _id: id,
      cragId,
      name: 'Main Wall',
      geo: null,
      routes,
      images: [],
      order: 0,
      version: 1,
      updatedAt: UPDATED,
    });
  }

  async function seedRoshka(): Promise<void> {
    await seedCrag('roshka');
    await seedSector('main', 'roshka', [route('r1', { name: 'Classic', externalId: 'ext-1' }), route('r2')]);
    await db.collection<UserProfileDocument>('user_profiles').insertMany([
      { _id: 'climber', name: 'Clara Climber', createdAt: UPDATED, updatedAt: UPDATED },
      { _id: 'other', name: 'Oscar Other', createdAt: UPDATED, updatedAt: UPDATED },
    ]);
  }

  async function seedAscent(
    uid: string,
    date: string,
    createdAt: string,
    fields: Partial<AscentDocument> = {},
  ): Promise<string> {
    const at = new Date(createdAt);
    const { insertedId } = await db.collection<AscentDocument>('ascents').insertOne(defined({
      uid,
      cragId: 'roshka',
      routeId: 'r1',
      routeExternalId: 'ext-1',
      route: SNAPSHOT,
      date,
      type: 'redpoint',
      tries: 3,
      createdAt: at,
      updatedAt: at,
      ...fields,
    }));
    return insertedId.toHexString();
  }

  async function seedComment(
    uid: string,
    comment: string,
    createdAt: string,
    fields: Partial<RouteCommentDocument> = {},
  ): Promise<string> {
    const at = new Date(createdAt);
    const { insertedId } = await db.collection<RouteCommentDocument>('route_comments').insertOne(defined({
      uid,
      cragId: 'roshka',
      routeId: 'r1',
      routeExternalId: 'ext-1',
      comment,
      createdAt: at,
      updatedAt: at,
      ...fields,
    }));
    return insertedId.toHexString();
  }

  /** Days out of order with when they were saved, and one ascent with no comment. */
  async function seedMixedFeed(): Promise<{ lateAscentId: string }> {
    await seedRoshka();
    const lateAscentId = await seedAscent('climber', '2026-12-10', '2026-12-20T08:00:00.000Z', {
      comment: 'Logged late',
      rating: 2,
    });
    await seedComment('other', 'Morning note', '2026-12-15T09:00:00.000Z');
    await seedAscent('other', '2026-12-15', '2026-12-15T18:00:00.000Z', { type: 'flash', tries: undefined, comment: 'Pumpy' });
    await seedAscent('climber', '2026-12-12', '2026-12-12T12:00:00.000Z');
    await seedComment('climber', 'Old note', '2026-12-01T10:00:00.000Z');
    await seedComment('climber', 'Other route', '2026-12-16T10:00:00.000Z', { routeId: 'r2', routeExternalId: undefined });
    return { lateAscentId };
  }

  it('lists comments and commented ascents to anyone, by the day of the climb, newest first', async () => {
    const { lateAscentId } = await seedMixedFeed();

    const res = await feed('/api/routes/r1/feed');

    expect(res.status).toBe(200);
    expect(texts(res.body.items)).toEqual([
      'ascent:Pumpy',
      'comment:Morning note',
      'ascent:Logged late',
      'comment:Old note',
    ]);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.items[2]).toEqual({
      kind: 'ascent',
      id: lateAscentId,
      date: '2026-12-10',
      type: 'redpoint',
      tries: 3,
      rating: 2,
      comment: 'Logged late',
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
      author: { uid: 'climber', name: 'Clara Climber' },
    });
    expect(res.body.items[1]).toEqual({
      kind: 'comment',
      id: expect.stringMatching(/^[0-9a-f]{24}$/),
      routeId: 'r1',
      comment: 'Morning note',
      createdAt: '2026-12-15T09:00:00.000Z',
      updatedAt: '2026-12-15T09:00:00.000Z',
      author: { uid: 'other', name: 'Oscar Other' },
    });
  });

  it('lists every ascent with the all filter', async () => {
    await seedMixedFeed();

    const res = await feed('/api/routes/r1/feed?filter=all');

    expect(res.status).toBe(200);
    expect(texts(res.body.items)).toEqual([
      'ascent:Pumpy',
      'comment:Morning note',
      'ascent:-',
      'ascent:Logged late',
      'comment:Old note',
    ]);
  });

  it('keeps an ascent with no comment in the comments filter when the climber gave a grade', async () => {
    await seedRoshka();
    await seedAscent('climber', '2026-12-05', '2026-12-05T10:00:00.000Z', { gradeOpinion: '6b' });
    await seedAscent('other', '2026-12-04', '2026-12-04T10:00:00.000Z');
    // The route's own grade, given by the climber, counts too.
    await seedAscent('climber', '2026-12-03', '2026-12-03T10:00:00.000Z', { gradeOpinion: '6a' });

    const res = await feed('/api/routes/r1/feed');

    expect(res.status).toBe(200);
    expect(res.body.items.map((item: RouteFeedItem) => item.kind === 'ascent' && item.gradeOpinion)).toEqual(['6b', '6a']);
    const all = await feed('/api/routes/r1/feed?filter=all');
    expect(all.body.items).toHaveLength(3);
  });

  it('pages by cursor without repeats or gaps, also between items saved at the same moment', async () => {
    await seedRoshka();
    const same = '2026-12-05T10:00:00.000Z';
    await seedAscent('climber', '2026-12-05', same, { comment: 'a1' });
    await seedAscent('other', '2026-12-05', same, { comment: 'a2' });
    await seedComment('climber', 'c1', same);
    await seedComment('other', 'c2', same);
    await seedAscent('climber', '2026-12-04', '2026-12-06T10:00:00.000Z', { comment: 'a3' });

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const path: string = `/api/routes/r1/feed?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const res = await feed(path);
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...res.body.items.map((item: RouteFeedItem) => item.id));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    const all = await feed('/api/routes/r1/feed?limit=50');
    expect(all.body.items.map((item: RouteFeedItem) => item.id)).toEqual(seen);
  });

  it('finds what was saved under the route\'s old id by its upstream id', async () => {
    await seedRoshka();
    await seedAscent('climber', '2026-12-05', '2026-12-05T10:00:00.000Z', { routeId: 'r1-old', comment: 'Old id' });
    await seedComment('climber', 'Old id comment', '2026-12-04T10:00:00.000Z', { routeId: 'r1-old' });
    // Another crag's route with the same upstream id.
    await seedComment('climber', 'Elsewhere', '2026-12-06T10:00:00.000Z', { cragId: 'other-crag', routeId: 'x1' });

    const res = await feed('/api/routes/r1/feed');

    expect(texts(res.body.items)).toEqual(['ascent:Old id', 'comment:Old id comment']);
    expect(res.body.items[1].routeId).toBe('r1');
  });

  it('shows an ascent logged through the API, with its climber\'s name', async () => {
    await seedCrag('roshka');
    await seedSector('main', 'roshka', [route('r1')]);
    const logged = await request(climber)
      .post('/api/routes/r1/ascents')
      .set('Authorization', 'Bearer any')
      .send({ date: '2026-12-01', type: 'flash', comment: 'Nice' });
    expect(logged.status).toBe(201);

    const res = await feed('/api/routes/r1/feed');

    expect(res.body.items).toEqual([
      expect.objectContaining({ kind: 'ascent', id: logged.body.id, comment: 'Nice', author: { uid: 'climber', name: 'Clara Climber' } }),
    ]);
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  it('rejects a bad filter, limit, cursor, or parameter', async () => {
    await seedRoshka();
    for (const query of ['filter=mine', 'limit=0', 'limit=51', 'limit=two', 'cursor=abc', 'sort=asc']) {
      expect((await feed(`/api/routes/r1/feed?${query}`)).status, query).toBe(400);
    }
  });

  it('does not find the feed of a missing route, nor of a hidden crag\'s route', async () => {
    await seedCrag('hidden', { published: false });
    await seedSector('secret', 'hidden', [route('h1')]);

    expect((await feed('/api/routes/nope/feed')).status).toBe(404);
    expect((await feed('/api/routes/h1/feed')).status).toBe(404);
    expect((await feed('/api/routes/h1/feed', climber)).status).toBe(404);
    expect((await feed('/api/routes/h1/feed', superadmin)).status).toBe(200);
  });
});
