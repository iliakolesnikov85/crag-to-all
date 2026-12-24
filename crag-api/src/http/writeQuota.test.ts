import { CRAG_DATA_PROTOCOL } from '@crag-to-all/shared-crag';
import type { CragDocument, Db, SectorDocument, StoredRoute } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useApiServer } from '../test/apiServer';
import type { AuthCaller, AuthDirectory } from '../types';
import type { WriteQuotaOptions } from './writeQuota';

const CLIMBER: AuthCaller = { uid: 'climber', email: 'climber@example.com', emailVerified: true, superadmin: false };
const OTHER: AuthCaller = { uid: 'other', email: 'other@example.com', emailVerified: true, superadmin: false };
const SUPERADMIN: AuthCaller = { uid: 'boss', email: 'boss@example.com', emailVerified: true, superadmin: true };
const UPDATED = new Date('2026-11-01T10:00:00.000Z');
const MINUTE = 60_000;
/** Windows are aligned to the epoch. Each window of these tests starts at this time. */
const START = Date.parse('2026-12-01T09:00:00.000Z');

const directory: AuthDirectory = {
  async findByEmail() {
    return null;
  },
  async getByUids() {
    return [];
  },
  async setName() {},
  async setDisabled() {},
  async deleteUser() {},
};

function route(id: string): StoredRoute {
  return { id, name: id, grade: '6a', sectorName: 'Main Wall', description: '', tags: [], images: [] };
}

describe('write quotas', () => {
  const server = useApiServer();
  let db!: Db;
  let time = START;
  const clock = () => time;

  function appWith(caller: AuthCaller, quotas: WriteQuotaOptions['quotas']): Express {
    return server.appFor(caller, directory, { writeQuotas: { quotas, now: clock } });
  }

  function post(app: Express, path: string, body: object) {
    return request(app).post(path).set({ Authorization: 'Bearer any' }).send(body);
  }

  function comment(app: Express, text = 'Nice') {
    return post(app, '/api/routes/r1/comments', { comment: text });
  }

  beforeAll(() => {
    db = server.db;
  });

  beforeEach(async () => {
    time = START;
    await db.collection<CragDocument>('crags').insertOne({
      _id: 'roshka',
      name: 'Roshka',
      source: 'external',
      protocolVersion: CRAG_DATA_PROTOCOL,
      description: [],
      trails: [],
      markers: [],
      published: true,
      version: 1,
      updatedAt: UPDATED,
    });
    await db.collection<SectorDocument>('sectors').insertOne({
      _id: 'main',
      cragId: 'roshka',
      name: 'Main Wall',
      geo: null,
      routes: ['r1', 'r2', 'r3', 'r4'].map(route),
      images: [],
      order: 0,
      version: 1,
      updatedAt: UPDATED,
    });
  });

  it('refuses a comment past the limit with 429, Retry-After, and nothing saved', async () => {
    const app = appWith(CLIMBER, { 'comment.create': [{ windowMs: 10 * MINUTE, max: 3 }] });
    for (let i = 0; i < 3; i += 1) {
      expect((await comment(app)).status).toBe(201);
    }
    time = START + 3 * MINUTE;
    const refused = await comment(app);

    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBe('420');
    expect(refused.body).toEqual({
      error: 'rate_limited',
      message: 'Too many comments. Try again in 7 minutes.',
      retryAfterSeconds: 420,
    });
    expect(await db.collection('route_comments').countDocuments()).toBe(3);
  });

  it('allows writes again once the window is over', async () => {
    const app = appWith(CLIMBER, { 'comment.create': [{ windowMs: MINUTE, max: 1 }] });
    expect((await comment(app)).status).toBe(201);
    expect((await comment(app)).status).toBe(429);

    time = START + MINUTE;
    expect((await comment(app)).status).toBe(201);
  });

  it('counts each user on their own', async () => {
    const quotas = { 'comment.create': [{ windowMs: MINUTE, max: 1 }] };
    expect((await comment(appWith(CLIMBER, quotas))).status).toBe(201);
    expect((await comment(appWith(OTHER, quotas))).status).toBe(201);
    expect((await comment(appWith(CLIMBER, quotas))).status).toBe(429);
  });

  it('refuses once any window is full, and says when the full one ends', async () => {
    const app = appWith(CLIMBER, {
      'comment.create': [{ windowMs: MINUTE, max: 2 }, { windowMs: 180 * MINUTE, max: 3 }],
    });
    expect((await comment(app)).status).toBe(201);
    expect((await comment(app)).status).toBe(201);
    expect((await comment(app)).status).toBe(429);

    time = START + MINUTE;
    expect((await comment(app)).status).toBe(201);
    const refused = await comment(app);
    expect(refused.status).toBe(429);
    expect(refused.body.message).toBe('Too many comments. Try again in 3 hours.');
  });

  it('gives a superadmin no limit', async () => {
    const app = appWith(SUPERADMIN, { 'comment.create': [{ windowMs: MINUTE, max: 1 }] });
    for (let i = 0; i < 3; i += 1) {
      expect((await comment(app)).status).toBe(201);
    }
  });

  it('lets exactly the limit through when writes arrive at once', async () => {
    const app = appWith(CLIMBER, { 'comment.create': [{ windowMs: MINUTE, max: 10 }] });
    const statuses = (await Promise.all(Array.from({ length: 20 }, () => comment(app)))).map((res) => res.status);

    expect(statuses.filter((status) => status === 201)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(10);
    expect(await db.collection('route_comments').countDocuments()).toBe(10);
  });

  it('limits logged ascents', async () => {
    const app = appWith(CLIMBER, { 'ascent.create': [{ windowMs: MINUTE, max: 2 }] });
    const ascent = (routeId: string) => post(app, `/api/routes/${routeId}/ascents`, { date: '2026-11-30', type: 'flash' });
    expect((await ascent('r1')).status).toBe(201);
    expect((await ascent('r2')).status).toBe(201);
    const refused = await ascent('r3');

    expect(refused.status).toBe(429);
    expect(refused.body.message).toBe('Too many ascents. Try again in 1 minute.');
    expect(await db.collection('ascents').countDocuments()).toBe(2);
  });

  it('limits name changes', async () => {
    const app = appWith(CLIMBER, { 'profile.update': [{ windowMs: MINUTE, max: 1 }] });
    const rename = (name: string) => request(app).put('/api/me/profile').set({ Authorization: 'Bearer any' }).send({ name });
    expect((await rename('Clara')).status).toBe(200);
    const refused = await rename('Clara C');

    expect(refused.status).toBe(429);
    expect(refused.body.message).toBe('Too many name changes. Try again in 1 minute.');
  });

  it('leaves edits of a user\'s own comment unlimited', async () => {
    const app = appWith(CLIMBER, { 'comment.create': [{ windowMs: MINUTE, max: 1 }] });
    const created = await comment(app);
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app)
        .put(`/api/comments/${created.body.id}`)
        .set({ Authorization: 'Bearer any' })
        .send({ comment: `Edit ${i}` });
      expect(res.status).toBe(200);
    }
  });

  it('keeps each window\'s counter until the window ends', async () => {
    const app = appWith(CLIMBER, { 'comment.create': [{ windowMs: 10 * MINUTE, max: 5 }] });
    await comment(app);
    const counters = await db.collection('rate_limits').find().toArray();

    expect(counters).toEqual([{
      _id: `comment.create:climber:${10 * MINUTE}:${START}`,
      count: 1,
      expiresAt: new Date(START + 10 * MINUTE),
    }]);
  });
});
