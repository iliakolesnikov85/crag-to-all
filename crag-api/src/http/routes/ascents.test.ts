import { CRAG_DATA_PROTOCOL, type AuditEntry } from '@crag-to-all/shared-crag';
import type {
  AscentDocument,
  CragDocument,
  Db,
  SectorDocument,
  StoredRoute,
  UserProfileDocument,
} from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../../log/logger';
import { useApiServer } from '../../test/apiServer';
import type { AuthCaller } from '../../types';

const CLIMBER: AuthCaller = { uid: 'climber', email: 'climber@example.com', emailVerified: true, superadmin: false };
const OTHER: AuthCaller = { uid: 'other', email: 'other@example.com', emailVerified: true, superadmin: false };
const OWNER: AuthCaller = { uid: 'owner', email: 'owner@example.com', emailVerified: true, superadmin: false };
const SUPERADMIN: AuthCaller = { uid: 'boss', email: 'boss@example.com', emailVerified: true, superadmin: true };
const UPDATED = new Date('2026-11-01T10:00:00.000Z');

function route(id: string, fields: Partial<StoredRoute> = {}): StoredRoute {
  return { id, name: id, grade: '6a', sectorName: '', description: '', tags: [], images: [], ...fields };
}

describe('ascent routes', () => {
  const server = useApiServer();
  let db!: Db;
  let climber!: Express;
  let other!: Express;
  let owner!: Express;
  let superadmin!: Express;

  beforeAll(() => {
    db = server.db;
    climber = server.appFor(CLIMBER);
    other = server.appFor(OTHER);
    owner = server.appFor(OWNER);
    superadmin = server.appFor(SUPERADMIN);
  });

  afterEach(() => setLogSink(null));

  function as(app: Express) {
    const auth = { Authorization: 'Bearer any' };
    return {
      get: (path: string) => request(app).get(path).set(auth),
      post: (path: string) => request(app).post(path).set(auth),
      put: (path: string) => request(app).put(path).set(auth),
      delete: (path: string) => request(app).delete(path).set(auth),
    };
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

  async function seedSector(id: string, cragId: string, name: string, routes: StoredRoute[]): Promise<void> {
    await db.collection<SectorDocument>('sectors').insertOne({
      _id: id,
      cragId,
      name,
      geo: null,
      routes: routes.map((item) => ({ ...item, sectorName: name })),
      images: [],
      order: 0,
      version: 1,
      updatedAt: UPDATED,
    });
  }

  async function setRoutes(sectorId: string, routes: StoredRoute[]): Promise<void> {
    await db.collection<SectorDocument>('sectors').updateOne({ _id: sectorId }, { $set: { routes } });
  }

  async function seedRoshka(): Promise<void> {
    await seedCrag('roshka', { name: 'Roshka' });
    await seedSector('main', 'roshka', 'Main Wall', [
      route('r1', { name: 'Classic', grade: '6a', type: 'Sport', externalId: 'ext-1' }),
      route('b1', { name: 'Blocky', grade: '6B', type: 'Boulder', externalId: 'ext-2' }),
      route('plain', { name: 'Plain', grade: '5c' }),
    ]);
  }

  async function logAscent(app: Express, routeId: string, body: object) {
    const res = await as(app).post(`/api/routes/${routeId}/ascents`).send(body);
    expect(res.status).toBe(201);
    return res.body as { id: string };
  }

  async function storedAscent(id: string) {
    const docs = await db.collection<AscentDocument>('ascents').find().toArray();
    return docs.find((doc) => doc._id.toHexString() === id);
  }

  it('logs an ascent and lists it with the route as it is now', async () => {
    await seedRoshka();

    const res = await as(climber).post('/api/routes/r1/ascents').send({
      date: '2026-06-01',
      type: 'redpoint',
      tries: 3,
      rating: 2,
      comment: ' Great line ',
    });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{24}$/),
      date: '2026-06-01',
      type: 'redpoint',
      tries: 3,
      rating: 2,
      comment: 'Great line',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      route: {
        id: 'r1',
        name: 'Classic',
        grade: '6a',
        type: 'Sport',
        sectorId: 'main',
        sectorName: 'Main Wall',
        cragId: 'roshka',
        cragName: 'Roshka',
      },
    });
    expect(res.headers.location).toBe(`/api/ascents/${res.body.id}`);
    expect(JSON.stringify(res.body)).not.toContain('ext-1');

    const stored = await storedAscent(res.body.id);
    expect(stored).toMatchObject({
      uid: 'climber',
      cragId: 'roshka',
      routeId: 'r1',
      routeExternalId: 'ext-1',
      route: { name: 'Classic', grade: '6a', type: 'Sport', sectorName: 'Main Wall', cragName: 'Roshka' },
    });

    const mine = await as(climber).get('/api/me/ascents');
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ ascents: [res.body] });
  });

  it('saves the climber\'s profile with the token\'s name on their first ascent', async () => {
    await seedRoshka();
    const named = server.appFor({ ...CLIMBER, name: 'Clara Climber' });

    expect((await as(named).post('/api/routes/r1/ascents').send({ date: '2026-06-01', type: 'flash' })).status).toBe(201);

    const profile = await db.collection<UserProfileDocument>('user_profiles').findOne({ _id: 'climber' });
    expect(profile).toMatchObject({ name: 'Clara Climber' });
  });

  it('keeps a grade opinion and stores nothing for fields not given', async () => {
    await seedRoshka();

    const created = await logAscent(climber, 'plain', {
      date: '2026-06-01',
      type: 'flash',
      gradeOpinion: '6a',
      tries: null,
      comment: '  ',
    });

    expect(created).toMatchObject({ gradeOpinion: '6a', route: { id: 'plain', grade: '5c' } });
    expect(created).not.toHaveProperty('route.type');
    const stored = await storedAscent(created.id);
    expect(Object.keys(stored ?? {}).sort()).toEqual([
      '_id', 'cragId', 'createdAt', 'date', 'gradeOpinion', 'route', 'routeId', 'type', 'uid', 'updatedAt',
    ]);
  });

  it('stores a grade opinion only when the climber gave one, also the route\'s own grade', async () => {
    await seedRoshka();

    const none = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash' });
    const unknown = await logAscent(climber, 'b1', { date: '2026-06-01', type: 'flash', gradeOpinion: '?' });
    const same = await logAscent(climber, 'plain', { date: '2026-06-01', type: 'flash', gradeOpinion: '5c' });

    expect(none).not.toHaveProperty('gradeOpinion');
    expect(unknown).not.toHaveProperty('gradeOpinion');
    expect(same).toMatchObject({ gradeOpinion: '5c' });
    expect(await storedAscent(none.id)).not.toHaveProperty('gradeOpinion');
    expect(await storedAscent(unknown.id)).not.toHaveProperty('gradeOpinion');
    expect(await storedAscent(same.id)).toMatchObject({ gradeOpinion: '5c' });

    const replaced = await as(climber).put(`/api/ascents/${same.id}`).send({ date: '2026-06-01', type: 'flash', gradeOpinion: '?' });
    expect(replaced.status).toBe(200);
    expect(replaced.body).not.toHaveProperty('gradeOpinion');
    expect(await storedAscent(same.id)).not.toHaveProperty('gradeOpinion');
  });

  it('never takes an onsight of a boulder, and takes tries on a redpoint only', async () => {
    await seedRoshka();

    const onsight = await as(climber).post('/api/routes/b1/ascents').send({ date: '2026-06-01', type: 'onsight' });
    expect(onsight.status).toBe(400);
    expect(onsight.body.message).toBe('type: onsight is not possible on a Boulder route');
    await logAscent(climber, 'b1', { date: '2026-06-01', type: 'flash' });
    await logAscent(climber, 'r1', { date: '2026-06-01', type: 'onsight' });
    await logAscent(climber, 'plain', { date: '2026-06-01', type: 'onsight' });

    const flashTries = await as(climber).post('/api/routes/r1/ascents').send({ date: '2026-06-01', type: 'flash', tries: 2 });
    expect(flashTries.status).toBe(400);
    expect(flashTries.body.message).toMatch(/^tries:/);
  });

  it('does not find a missing route, nor a route of a hidden crag the caller cannot read', async () => {
    await seedCrag('hidden', { published: false });
    await seedSector('secret', 'hidden', 'Secret', [route('h1')]);

    expect((await as(climber).post('/api/routes/nope/ascents').send({ date: '2026-06-01', type: 'flash' })).status).toBe(404);
    const hidden = await as(climber).post('/api/routes/h1/ascents').send({ date: '2026-06-01', type: 'flash' });
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual({ error: 'not_found', message: 'route not found' });

    await db.collection('crag_members').insertOne({ cragId: 'hidden', userId: CLIMBER.uid, role: 'admin' });
    await logAscent(climber, 'h1', { date: '2026-06-01', type: 'flash' });
  });

  it('needs a signed-in user', async () => {
    await seedRoshka();
    expect((await request(server.app).get('/api/me/ascents')).status).toBe(401);
    expect((await request(server.app).post('/api/routes/r1/ascents').send({ date: '2026-06-01', type: 'flash' })).status).toBe(401);
  });

  it('lists only the caller\'s ascents, newest day first', async () => {
    await seedRoshka();
    await logAscent(climber, 'r1', { date: '2026-05-01', type: 'redpoint', comment: 'may' });
    await logAscent(climber, 'b1', { date: '2026-06-01', type: 'flash', comment: 'june first' });
    await logAscent(climber, 'plain', { date: '2026-06-01', type: 'flash', comment: 'june second' });
    await logAscent(other, 'r1', { date: '2026-07-01', type: 'flash', comment: 'not mine' });

    const res = await as(climber).get('/api/me/ascents');

    expect(res.status).toBe(200);
    expect(res.body.ascents.map((item: { comment: string }) => item.comment)).toEqual(['june second', 'june first', 'may']);
  });

  it('replaces and deletes only the caller\'s own ascent', async () => {
    await seedRoshka();
    const created = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'redpoint', tries: 4, rating: 3 });
    const path = `/api/ascents/${created.id}`;

    expect((await as(other).put(path).send({ date: '2026-06-02', type: 'flash' })).status).toBe(404);
    expect((await as(other).delete(path)).status).toBe(404);

    const replaced = await as(climber).put(path).send({ date: '2026-06-02', type: 'onsight', gradeOpinion: '6a+' });
    expect(replaced.status).toBe(200);
    expect(replaced.body).toMatchObject({ id: created.id, date: '2026-06-02', type: 'onsight', gradeOpinion: '6a+' });
    expect(replaced.body).not.toHaveProperty('tries');
    expect(replaced.body).not.toHaveProperty('rating');
    const stored = await storedAscent(created.id);
    expect(stored?.uid).toBe('climber');
    expect(stored?.createdAt.toISOString()).toBe((created as unknown as { createdAt: string }).createdAt);
    expect(stored?.updatedAt.getTime()).toBeGreaterThanOrEqual(stored?.createdAt.getTime() ?? 0);

    expect((await as(climber).put('/api/ascents/abc').send({ date: '2026-06-02', type: 'flash' })).status).toBe(400);
    expect((await as(climber).delete(path)).status).toBe(204);
    expect((await as(climber).delete(path)).status).toBe(404);
    expect((await as(climber).get('/api/me/ascents')).body).toEqual({ ascents: [] });
  });

  it('takes one ascent of a route a day from each climber', async () => {
    await seedRoshka();
    const first = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash' });

    const again = await as(climber).post('/api/routes/r1/ascents').send({ date: '2026-06-01', type: 'redpoint' });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: 'already_exists', message: 'You already logged this route on 2026-06-01.' });

    const second = await logAscent(climber, 'r1', { date: '2026-06-02', type: 'redpoint' });
    await logAscent(climber, 'b1', { date: '2026-06-01', type: 'flash' });
    await logAscent(other, 'r1', { date: '2026-06-01', type: 'flash' });

    const moved = await as(climber).put(`/api/ascents/${second.id}`).send({ date: '2026-06-01', type: 'redpoint' });
    expect(moved.status).toBe(409);
    expect((await storedAscent(second.id))?.date).toBe('2026-06-02');
    const kept = await as(climber).put(`/api/ascents/${first.id}`).send({ date: '2026-06-01', type: 'redpoint', tries: 2 });
    expect(kept.status).toBe(200);
    expect((await as(climber).get('/api/me/ascents')).body.ascents).toHaveLength(3);
  });

  it('counts an ascent saved under the route\'s old id on the same day', async () => {
    await seedRoshka();
    await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash' });
    await setRoutes('main', [route('r1-new', { name: 'Classic', type: 'Sport', externalId: 'ext-1' })]);

    const again = await as(climber).post('/api/routes/r1-new/ascents').send({ date: '2026-06-01', type: 'flash' });

    expect(again.status).toBe(409);
    await logAscent(climber, 'r1-new', { date: '2026-06-02', type: 'flash' });
  });

  it('lets an owner or admin of the crag, or a superadmin, delete another user\'s ascent, with an audit entry', async () => {
    await seedRoshka();
    await seedCrag('other-crag');
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: OWNER.uid, role: 'owner' },
      { cragId: 'other-crag', userId: OTHER.uid, role: 'admin' },
    ]);
    const byOwner = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash', comment: 'Spam' });
    const bySuperadmin = await logAscent(climber, 'b1', { date: '2026-06-02', type: 'redpoint', tries: 2 });

    expect((await as(other).delete(`/api/ascents/${byOwner.id}`)).status).toBe(404);
    expect((await as(owner).put(`/api/ascents/${byOwner.id}`).send({ date: '2026-06-01', type: 'flash' })).status).toBe(404);
    expect((await as(owner).delete(`/api/ascents/${byOwner.id}`)).status).toBe(204);
    expect((await as(superadmin).delete(`/api/ascents/${bySuperadmin.id}`)).status).toBe(204);
    expect((await as(superadmin).delete(`/api/ascents/${bySuperadmin.id}`)).status).toBe(404);

    const entries = await db.collection<AuditEntry>('audit_log').find().sort({ ts: 1 }).toArray();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      action: 'ascent.delete',
      cragId: 'roshka',
      actor: { type: 'user', uid: 'owner' },
      target: { type: 'ascent', id: byOwner.id, label: 'Classic' },
      snapshot: { uid: 'climber', id: byOwner.id, type: 'flash', comment: 'Spam', route: { id: 'r1' } },
    });
    expect(entries[1]).toMatchObject({
      actor: { uid: 'boss' },
      target: { type: 'ascent', id: bySuperadmin.id, label: 'Blocky' },
    });
    const owners = await as(owner).get('/api/audit?cragId=roshka&action=ascent.delete');
    expect(owners.status).toBe(200);
    expect(owners.body.entries).toHaveLength(2);
    expect((await as(climber).get('/api/me/ascents')).body).toEqual({ ascents: [] });
  });

  it('finds the route again by its upstream id after the id changed or the route moved', async () => {
    await seedRoshka();
    await seedSector('cave', 'roshka', 'Cave', []);
    await seedCrag('other-crag');
    await seedSector('elsewhere', 'other-crag', 'Elsewhere', [route('x1', { externalId: 'ext-1' })]);
    const created = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash' });

    await setRoutes('main', [route('r1-new', { name: 'Classic Direct', grade: '6a+', type: 'Sport', externalId: 'ext-1' })]);
    let [listed] = (await as(climber).get('/api/me/ascents')).body.ascents;
    expect(listed.route).toMatchObject({ id: 'r1-new', name: 'Classic Direct', grade: '6a+', sectorId: 'main' });
    // Logged with no grade of the climber's, so none shows after the regrade.
    expect(listed).not.toHaveProperty('gradeOpinion');

    await setRoutes('main', []);
    await setRoutes('cave', [route('r1-cave', { name: 'Classic Direct', sectorName: 'Cave', externalId: 'ext-1' })]);
    [listed] = (await as(climber).get('/api/me/ascents')).body.ascents;
    expect(listed.route).toMatchObject({ id: 'r1-cave', sectorId: 'cave', sectorName: 'Cave', cragId: 'roshka' });

    const replaced = await as(climber).put(`/api/ascents/${created.id}`).send({ date: '2026-06-01', type: 'flash' });
    expect(replaced.status).toBe(200);
    expect((await storedAscent(created.id))?.routeId).toBe('r1-cave');
  });

  it('names the first topo of the route for a thumbnail, and none once the route is gone', async () => {
    await seedCrag('roshka', { name: 'Roshka' });
    await seedSector('main', 'roshka', 'Main Wall', [
      route('r1', {
        externalId: 'ext-1',
        images: [
          { imageFile: 'wall.webp', routeIndex: 1 },
          { imageFile: 'close-up.webp', routeIndex: 2 },
        ],
      }),
    ]);
    const created = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash' });

    let [listed] = (await as(climber).get('/api/me/ascents')).body.ascents;
    expect(listed.route.topoImageFile).toBe('wall.webp');

    await setRoutes('main', [route('r1', { externalId: 'ext-1' })]);
    [listed] = (await as(climber).get('/api/me/ascents')).body.ascents;
    expect(listed.route).not.toHaveProperty('topoImageFile');

    await setRoutes('main', []);
    [listed] = (await as(climber).get('/api/me/ascents')).body.ascents;
    expect(listed.route).toMatchObject({ id: null });
    expect(listed.route).not.toHaveProperty('topoImageFile');
    expect((await storedAscent(created.id))?.route).not.toHaveProperty('topoImageFile');
  });

  it('shows the route as it was when the route is gone', async () => {
    await seedRoshka();
    await seedCrag('other-crag');
    await seedSector('elsewhere', 'other-crag', 'Elsewhere', [route('x2', { externalId: 'ext-2' })]);
    const created = await logAscent(climber, 'b1', { date: '2026-06-01', type: 'flash' });
    await setRoutes('main', [route('r1')]);
    await db.collection<CragDocument>('crags').updateOne({ _id: 'roshka' }, { $set: { name: 'Roshka Valley' } });

    const [listed] = (await as(climber).get('/api/me/ascents')).body.ascents;

    expect(listed.route).toEqual({
      id: null,
      name: 'Blocky',
      grade: '6B',
      type: 'Boulder',
      sectorId: null,
      sectorName: 'Main Wall',
      cragId: 'roshka',
      cragName: 'Roshka Valley',
    });
    const onsight = await as(climber).put(`/api/ascents/${created.id}`).send({ date: '2026-06-01', type: 'onsight' });
    expect(onsight.status).toBe(400);
    const edited = await as(climber).put(`/api/ascents/${created.id}`).send({ date: '2026-06-03', type: 'redpoint', tries: 2 });
    expect(edited.status).toBe(200);
    expect(edited.body.route).toMatchObject({ id: null, name: 'Blocky' });
    expect((await storedAscent(created.id))?.routeId).toBe('b1');
  });

  it('writes no audit entry and logs no missing-audit warning', async () => {
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));
    await seedRoshka();

    const created = await logAscent(climber, 'r1', { date: '2026-06-01', type: 'flash' });
    expect((await as(climber).put(`/api/ascents/${created.id}`).send({ date: '2026-06-01', type: 'onsight' })).status).toBe(200);
    expect((await as(climber).delete(`/api/ascents/${created.id}`)).status).toBe(204);

    expect(records.map((record) => record.message)).not.toContain('A change was saved without an audit entry');
    expect(await db.collection('audit_log').countDocuments()).toBe(0);
  });
});
