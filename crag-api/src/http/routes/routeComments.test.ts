import { CRAG_DATA_PROTOCOL, type AuditEntry } from '@crag-to-all/shared-crag';
import type { CragDocument, Db, SectorDocument, StoredRoute, UserProfileDocument } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../../log/logger';
import { useApiServer } from '../../test/apiServer';
import type { AuthCaller, AuthDirectory } from '../../types';

const CLIMBER: AuthCaller = {
  uid: 'climber',
  email: 'climber@example.com',
  emailVerified: true,
  name: 'Clara Climber',
  superadmin: false,
};
const OTHER: AuthCaller = {
  uid: 'other',
  email: 'other@example.com',
  emailVerified: true,
  name: 'Oscar Other',
  superadmin: false,
};
const OWNER: AuthCaller = { uid: 'owner', email: 'owner@example.com', emailVerified: true, superadmin: false };
const SUPERADMIN: AuthCaller = { uid: 'boss', email: 'boss@example.com', emailVerified: true, superadmin: true };
const UPDATED = new Date('2026-11-01T10:00:00.000Z');

/** Comments never read Auth, so every call fails the request that made it. */
const directory: AuthDirectory = {
  async findByEmail() {
    throw new Error('Comments read no Auth email');
  },
  async getByUids() {
    throw new Error('Comments read names from user_profiles, not Auth');
  },
  async setName() {
    throw new Error('Comments set no Auth name');
  },
  async setDisabled() {
    throw new Error('Comments disable no account');
  },
  async deleteUser() {
    throw new Error('Comments delete no account');
  },
};

function route(id: string, fields: Partial<StoredRoute> = {}): StoredRoute {
  return { id, name: id, grade: '6a', sectorName: 'Main Wall', description: '', tags: [], images: [], ...fields };
}

describe('route comment routes', () => {
  const server = useApiServer();
  let db!: Db;
  let anonymous!: Express;
  let climber!: Express;
  let other!: Express;
  let owner!: Express;
  let superadmin!: Express;

  beforeAll(() => {
    db = server.db;
    anonymous = server.appFor(CLIMBER, directory);
    climber = server.appFor(CLIMBER, directory);
    other = server.appFor(OTHER, directory);
    owner = server.appFor(OWNER, directory);
    superadmin = server.appFor(SUPERADMIN, directory);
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
  }

  async function comment(app: Express, routeId: string, text: string): Promise<{ id: string }> {
    const res = await as(app).post(`/api/routes/${routeId}/comments`).send({ comment: text });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function auditEntries(): Promise<AuditEntry[]> {
    return db.collection<AuditEntry>('audit_log').find().toArray();
  }

  function profiles() {
    return db.collection<UserProfileDocument>('user_profiles');
  }

  it('lists a route\'s comments to anyone, newest first, with author names and no emails', async () => {
    await seedRoshka();
    const first = await comment(climber, 'r1', ' Loose block on the right ');
    await comment(other, 'r1', 'Second');
    await comment(climber, 'r2', 'Another route');

    expect(first).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{24}$/),
      routeId: 'r1',
      comment: 'Loose block on the right',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      author: { uid: 'climber', name: 'Clara Climber' },
    });

    const res = await request(anonymous).get('/api/routes/r1/comments');
    expect(res.status).toBe(200);
    expect(res.body.comments.map((item: { comment: string }) => item.comment)).toEqual(['Second', 'Loose block on the right']);
    expect(res.body.comments[0].author).toEqual({ uid: 'other', name: 'Oscar Other' });
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  it('needs a sign-in and a comment that is not blank to write', async () => {
    await seedRoshka();
    expect((await request(server.app).post('/api/routes/r1/comments').send({ comment: 'Hi' })).status).toBe(401);
    expect((await as(climber).post('/api/routes/r1/comments').send({ comment: '   ' })).status).toBe(400);
    expect((await as(climber).post('/api/routes/r1/comments').send({ comment: 'x'.repeat(2001) })).status).toBe(400);
    expect((await as(climber).post('/api/routes/nope/comments').send({ comment: 'Hi' })).status).toBe(404);
  });

  it('does not find comments of a missing route, nor of a hidden crag\'s route', async () => {
    await seedCrag('hidden', { published: false });
    await seedSector('secret', 'hidden', [route('h1')]);

    expect((await request(server.app).get('/api/routes/nope/comments')).status).toBe(404);
    expect((await request(server.app).get('/api/routes/h1/comments')).status).toBe(404);
    expect((await as(climber).get('/api/routes/h1/comments')).status).toBe(404);
    expect((await as(superadmin).get('/api/routes/h1/comments')).status).toBe(200);
  });

  it('lets only the author edit a comment', async () => {
    await seedRoshka();
    const created = await comment(climber, 'r1', 'Draft');

    expect((await as(other).put(`/api/comments/${created.id}`).send({ comment: 'Mine now' })).status).toBe(403);
    expect((await as(superadmin).put(`/api/comments/${created.id}`).send({ comment: 'Edited' })).status).toBe(403);
    expect((await as(climber).put('/api/comments/65a1b2c3d4e5f60718293a4b').send({ comment: 'x' })).status).toBe(404);
    expect((await as(climber).put('/api/comments/abc').send({ comment: 'x' })).status).toBe(400);

    const edited = await as(climber).put(`/api/comments/${created.id}`).send({ comment: 'Final' });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ id: created.id, routeId: 'r1', comment: 'Final', author: { uid: 'climber' } });
    expect(await auditEntries()).toEqual([]);
  });

  it('lets the author delete a comment, with no audit entry', async () => {
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));
    await seedRoshka();
    const created = await comment(climber, 'r1', 'Oops');

    expect((await as(climber).delete(`/api/comments/${created.id}`)).status).toBe(204);
    expect((await as(climber).delete(`/api/comments/${created.id}`)).status).toBe(404);
    expect(await auditEntries()).toEqual([]);
    expect(records.map((record) => record.message)).not.toContain('A change was saved without an audit entry');
  });

  it('lets an owner or admin of the crag, or a superadmin, delete another user\'s comment, with an audit entry', async () => {
    await seedRoshka();
    await seedCrag('other-crag');
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: OWNER.uid, role: 'owner' },
      { cragId: 'other-crag', userId: OTHER.uid, role: 'admin' },
    ]);
    const byOwner = await comment(climber, 'r1', 'Spam');
    const bySuperadmin = await comment(climber, 'r1', 'More spam');

    expect((await as(other).delete(`/api/comments/${byOwner.id}`)).status).toBe(403);
    expect((await as(owner).delete(`/api/comments/${byOwner.id}`)).status).toBe(204);
    expect((await as(superadmin).delete(`/api/comments/${bySuperadmin.id}`)).status).toBe(204);

    const entries = await auditEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      action: 'comment.delete',
      cragId: 'roshka',
      actor: { type: 'user', uid: 'owner' },
      target: { type: 'comment', id: byOwner.id, label: 'Classic' },
    });
    expect(entries[1]).toMatchObject({ actor: { uid: 'boss' }, target: { id: bySuperadmin.id } });
    const owners = await as(owner).get('/api/audit?cragId=roshka');
    expect(owners.status).toBe(200);
    expect(owners.body.entries).toHaveLength(2);
    expect((await request(server.app).get('/api/routes/r1/comments')).body.comments).toEqual([]);
  });

  it('keeps a route\'s comments after the route\'s id changed', async () => {
    await seedRoshka();
    await comment(climber, 'r1', 'Before the extract');
    await db.collection<SectorDocument>('sectors').updateOne(
      { _id: 'main' },
      { $set: { routes: [route('r1-new', { name: 'Classic', externalId: 'ext-1' })] } },
    );

    const res = await request(server.app).get('/api/routes/r1-new/comments');
    expect(res.status).toBe(200);
    expect(res.body.comments).toEqual([expect.objectContaining({ routeId: 'r1-new', comment: 'Before the extract' })]);
    expect((await request(server.app).get('/api/routes/r1/comments')).status).toBe(404);
  });

  it('saves the author\'s profile from their first comment and keeps it when a later token has another name', async () => {
    await seedRoshka();
    await comment(climber, 'r1', 'First');
    const renamed = server.appFor({ ...CLIMBER, name: 'Old Token Name' }, directory);
    await comment(renamed, 'r1', 'Second');

    const profile = await profiles().findOne({ _id: 'climber' });
    expect(profile).toMatchObject({ name: 'Clara Climber', createdAt: expect.any(Date), updatedAt: expect.any(Date) });
    const res = await request(server.app).get('/api/routes/r1/comments');
    expect(res.body.comments.map((item: { author: unknown }) => item.author)).toEqual([
      { uid: 'climber', name: 'Clara Climber' },
      { uid: 'climber', name: 'Clara Climber' },
    ]);
  });

  it('shows a saved name change on every comment of the author', async () => {
    await seedRoshka();
    await comment(climber, 'r1', 'Hello');
    await profiles().updateOne({ _id: 'climber' }, { $set: { name: 'Clara C.' } });

    const res = await request(server.app).get('/api/routes/r1/comments');

    expect(res.body.comments[0].author).toEqual({ uid: 'climber', name: 'Clara C.' });
  });

  it('shows an author without a name when the token had none or there is no profile', async () => {
    await seedRoshka();
    const { name: _name, ...nameless } = OTHER;
    await comment(server.appFor(nameless, directory), 'r1', 'No name yet');
    await db.collection('route_comments').insertOne({
      uid: 'ghost',
      cragId: 'roshka',
      routeId: 'r1',
      comment: 'Before profiles',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });

    const res = await request(server.app).get('/api/routes/r1/comments');

    expect(res.body.comments.map((item: { author: unknown }) => item.author)).toEqual([
      { uid: 'other', name: null },
      { uid: 'ghost', name: null },
    ]);
  });
});
