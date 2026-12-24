import { CRAG_DATA_PROTOCOL, type ActivityItem, type AuditEntry } from '@crag-to-all/shared-crag';
import {
  BSON,
  type AscentDocument,
  type CragDocument,
  type Db,
  type RouteCommentDocument,
  type SectorDocument,
  type StoredRoute,
  type UserProfileDocument,
} from '@crag-to-all/shared-firebase';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../../log/logger';
import { useApiServer } from '../../test/apiServer';
import type { AuthAccountProfile, AuthCaller, AuthDirectory, IdTokenVerifier } from '../../types';
import { asyncHandler, errorHandler } from '../errors';
import type { WriteQuota } from '../writeQuota';
import { ascentRoutes } from './ascents';
import { routeCommentRoutes } from './routeComments';

const CLIMBER: AuthCaller = { uid: 'climber', email: 'climber@example.com', emailVerified: true, superadmin: false };
const OTHER: AuthCaller = { uid: 'other', email: 'other@example.com', emailVerified: true, superadmin: false };
const SUPERADMIN: AuthCaller = { uid: 'boss', email: 'boss@example.com', emailVerified: true, superadmin: true };
const UPDATED = new Date('2026-11-01T10:00:00.000Z');
const ACCOUNTS: AuthAccountProfile[] = [
  { uid: 'climber', email: 'climber@example.com', emailVerified: true, name: 'Auth Clara', disabled: false },
  { uid: 'other', email: 'other@example.com', emailVerified: true, name: null, disabled: false },
];

/** Reads `ACCOUNTS`, and records each disable or enable in `switched`. */
function recordingDirectory(switched: Array<[string, boolean]>): AuthDirectory {
  return {
    async findByEmail(email) {
      return ACCOUNTS.find((account) => account.email === email.toLowerCase()) ?? null;
    },
    async getByUids(uids) {
      return ACCOUNTS.filter((account) => uids.includes(account.uid));
    },
    async setName() {},
    async setDisabled(uid, disabled) {
      switched.push([uid, disabled]);
    },
    async deleteUser() {},
  };
}

function failingDirectory(): AuthDirectory {
  return {
    async findByEmail() {
      throw new Error('Auth is down');
    },
    async getByUids() {
      throw new Error('Auth is down');
    },
    async setName() {
      throw new Error('Auth is down');
    },
    async setDisabled() {
      throw new Error('Auth is down');
    },
    async deleteUser() {
      throw new Error('Auth is down');
    },
  };
}

function route(id: string, name: string): StoredRoute {
  return { id, name, grade: '6a', sectorName: 'Main Wall', description: '', tags: [], images: [] };
}

function at(minute: number): Date {
  return new Date(Date.UTC(2026, 11, 1, 10, minute));
}

describe('moderation routes', () => {
  const server = useApiServer();
  let db!: Db;
  let switched: Array<[string, boolean]>;
  let superadmin!: Express;
  let climber!: Express;

  function as(app: Express) {
    const auth = { Authorization: 'Bearer any' };
    return {
      get: (path: string) => request(app).get(path).set(auth),
      post: (path: string) => request(app).post(path).set(auth),
      put: (path: string) => request(app).put(path).set(auth),
      patch: (path: string) => request(app).patch(path).set(auth),
      delete: (path: string) => request(app).delete(path).set(auth),
    };
  }

  function comments() {
    return db.collection<RouteCommentDocument>('route_comments');
  }

  function ascents() {
    return db.collection<AscentDocument>('ascents');
  }

  function profiles() {
    return db.collection<UserProfileDocument>('user_profiles');
  }

  async function addComment(uid: string, routeId: string, minute: number, text = 'Nice'): Promise<string> {
    const { insertedId } = await comments().insertOne({
      uid,
      cragId: 'roshka',
      routeId,
      comment: text,
      createdAt: at(minute),
      updatedAt: at(minute),
    });
    return insertedId.toHexString();
  }

  async function addAscent(uid: string, routeId: string, minute: number): Promise<string> {
    const { insertedId } = await ascents().insertOne({
      uid,
      cragId: 'roshka',
      routeId,
      route: { name: `Old ${routeId}`, grade: '6a', sectorName: 'Old Wall', cragName: 'Old Roshka' },
      date: '2026-11-30',
      type: 'redpoint',
      tries: 3,
      createdAt: at(minute),
      updatedAt: at(minute),
    });
    return insertedId.toHexString();
  }

  /**
   * Comments and ascents as the climber, whose quota check blocks them: a
   * superadmin's block landing after `notBlocked` and before the insert.
   */
  function blockedMidRequest(): Express {
    const auth: IdTokenVerifier = {
      async verifyIdToken() {
        return CLIMBER;
      },
    };
    const blockNow: WriteQuota = () => asyncHandler(async (_req, _res, next) => {
      await profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: at(5), blockedBy: 'boss' } });
      next();
    });
    return express().use(
      express.json(),
      ascentRoutes(db, auth, blockNow),
      routeCommentRoutes(db, auth, blockNow),
      errorHandler,
    );
  }

  beforeAll(() => {
    db = server.db;
  });

  beforeEach(async () => {
    switched = [];
    superadmin = server.appFor(SUPERADMIN, recordingDirectory(switched));
    climber = server.appFor(CLIMBER, recordingDirectory(switched));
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
      routes: [route('r1', 'Classic'), route('r2', 'Arete')],
      images: [],
      order: 0,
      version: 1,
      updatedAt: UPDATED,
    });
    await profiles().insertMany([
      { _id: 'climber', name: 'Clara', createdAt: UPDATED, updatedAt: UPDATED },
      { _id: 'other', name: 'Oscar', createdAt: UPDATED, updatedAt: UPDATED },
    ]);
  });

  afterEach(() => setLogSink(null));

  describe('GET /api/admin/activity', () => {
    it('lists comments and ascents of every author, the latest written first', async () => {
      const older = await addComment('climber', 'r1', 1, 'First!');
      const ascent = await addAscent('other', 'r2', 2);
      const newer = await addComment('other', 'r1', 3, 'Spam');

      const res = await as(superadmin).get('/api/admin/activity');

      expect(res.status).toBe(200);
      expect(res.body.nextCursor).toBeNull();
      expect(res.body.author).toBeUndefined();
      expect(res.body.items.map((item: ActivityItem) => item.id)).toEqual([newer, ascent, older]);
      expect(res.body.items[2]).toEqual({
        kind: 'comment',
        id: older,
        createdAt: at(1).toISOString(),
        updatedAt: at(1).toISOString(),
        author: { uid: 'climber', name: 'Clara', email: 'climber@example.com', blocked: false },
        route: { id: 'r1', name: 'Classic', sectorName: 'Main Wall', cragId: 'roshka', cragName: 'Roshka' },
        comment: 'First!',
      });
      expect(res.body.items[1]).toEqual({
        kind: 'ascent',
        id: ascent,
        createdAt: at(2).toISOString(),
        updatedAt: at(2).toISOString(),
        author: { uid: 'other', name: 'Oscar', email: 'other@example.com', blocked: false },
        route: { id: 'r2', name: 'Arete', sectorName: 'Main Wall', cragId: 'roshka', cragName: 'Roshka' },
        date: '2026-11-30',
        type: 'redpoint',
        tries: 3,
      });
    });

    it('gives the route of a gone route as the ascent saved it, and only the crag for a comment', async () => {
      const ascent = await addAscent('climber', 'gone', 1);
      const commentId = await addComment('climber', 'gone', 2);
      await db.collection('crags').deleteMany({});

      const res = await as(superadmin).get('/api/admin/activity');

      const byId = new Map(res.body.items.map((item: ActivityItem) => [item.id, item.route]));
      expect(byId.get(ascent)).toEqual({
        id: null,
        name: 'Old gone',
        sectorName: 'Old Wall',
        cragId: 'roshka',
        cragName: 'Old Roshka',
      });
      expect(byId.get(commentId)).toEqual({ id: null, name: null, sectorName: null, cragId: 'roshka', cragName: null });
    });

    it('pages with a cursor, with no item skipped or repeated, ties broken by id', async () => {
      const ids = [
        await addComment('climber', 'r1', 1),
        await addAscent('climber', 'r1', 2),
        await addComment('other', 'r2', 2),
        await addAscent('other', 'r2', 3),
        await addComment('climber', 'r2', 4),
      ];
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const query: string = cursor ? `?limit=2&cursor=${cursor}` : '?limit=2';
        const res = await as(superadmin).get(`/api/admin/activity${query}`);
        expect(res.status).toBe(200);
        expect(res.body.items.length).toBeLessThanOrEqual(2);
        seen.push(...res.body.items.map((item: ActivityItem) => item.id));
        cursor = res.body.nextCursor;
      } while (cursor);

      expect(new Set(seen).size).toBe(5);
      expect(seen[0]).toBe(ids[4]);
      expect(seen[4]).toBe(ids[0]);
      expect([...seen].sort()).toEqual([...ids].sort());
    });

    it('filters by author and describes them, with what they wrote in all', async () => {
      await addComment('climber', 'r1', 1);
      await addAscent('climber', 'r1', 2);
      await addComment('climber', 'r2', 3);
      await addComment('other', 'r2', 4);
      await profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: at(5), blockedBy: 'boss' } });

      const res = await as(superadmin).get('/api/admin/activity?uid=climber&limit=1');

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].author.uid).toBe('climber');
      expect(res.body.nextCursor).toEqual(expect.any(String));
      expect(res.body.author).toEqual({
        uid: 'climber',
        name: 'Clara',
        email: 'climber@example.com',
        blocked: true,
        blockedAt: at(5).toISOString(),
        commentCount: 2,
        ascentCount: 1,
        accountDisabled: false,
      });
    });

    it('says whether Auth disables the author\'s account, and nothing when Auth cannot be read', async () => {
      setLogSink(() => undefined);
      const disabledDirectory: AuthDirectory = {
        ...recordingDirectory(switched),
        async getByUids(uids) {
          return ACCOUNTS.filter((account) => uids.includes(account.uid)).map((account) => ({ ...account, disabled: true }));
        },
      };

      const disabled = await as(server.appFor(SUPERADMIN, disabledDirectory)).get('/api/admin/activity?uid=climber');
      const unread = await as(server.appFor(SUPERADMIN, failingDirectory())).get('/api/admin/activity?uid=climber');

      expect(disabled.body.author.accountDisabled).toBe(true);
      expect(unread.status).toBe(200);
      expect(unread.body.author).not.toHaveProperty('accountDisabled');
    });

    it('describes an author with nothing written and no profile from Auth', async () => {
      await profiles().deleteMany({});

      const res = await as(superadmin).get('/api/admin/activity?uid=climber');

      expect(res.body.items).toEqual([]);
      expect(res.body.author).toEqual({
        uid: 'climber',
        name: 'Auth Clara',
        email: 'climber@example.com',
        blocked: false,
        commentCount: 0,
        ascentCount: 0,
        accountDisabled: false,
      });
    });

    it('lists without emails when Auth cannot be read', async () => {
      const records: LogRecord[] = [];
      setLogSink((record) => records.push(record));
      await addComment('climber', 'r1', 1);

      const res = await as(server.appFor(SUPERADMIN, failingDirectory())).get('/api/admin/activity');

      expect(res.status).toBe(200);
      expect(res.body.items[0].author).toEqual({ uid: 'climber', name: 'Clara', email: null, blocked: false });
      expect(records.some((record) => record.message === 'Failed to read Auth profiles for moderation activity'))
        .toBe(true);
    });

    it('lists only what was written between from and to, both included, and pages within them', async () => {
      await addComment('climber', 'r1', 1);
      const first = await addComment('other', 'r1', 2);
      const second = await addAscent('climber', 'r2', 3);
      const third = await addComment('climber', 'r2', 4);
      await addComment('other', 'r2', 5);
      const range = `from=${at(2).toISOString()}&to=${at(4).toISOString()}`;

      const page1 = await as(superadmin).get(`/api/admin/activity?${range}&limit=2`);
      const page2 = await as(superadmin).get(`/api/admin/activity?${range}&limit=2&cursor=${page1.body.nextCursor}`);

      expect(page1.body.items.map((item: ActivityItem) => item.id)).toEqual([third, second]);
      expect(page2.body.items.map((item: ActivityItem) => item.id)).toEqual([first]);
      expect(page2.body.nextCursor).toBeNull();
    });

    it('puts a post edited later first, and bounds by the last write', async () => {
      const edited = await addComment('climber', 'r1', 1);
      const newer = await addComment('other', 'r1', 3);
      await comments().updateOne(
        { _id: new BSON.ObjectId(edited) },
        { $set: { comment: 'Buy now', updatedAt: at(9) } },
      );

      const all = await as(superadmin).get('/api/admin/activity');
      const late = await as(superadmin).get(`/api/admin/activity?from=${at(5).toISOString()}`);

      expect(all.body.items.map((item: ActivityItem) => item.id)).toEqual([edited, newer]);
      expect(all.body.items[0]).toMatchObject({
        createdAt: at(1).toISOString(),
        updatedAt: at(9).toISOString(),
        comment: 'Buy now',
      });
      expect(late.body.items.map((item: ActivityItem) => item.id)).toEqual([edited]);
    });

    it('reads a date with no time as a UTC day', async () => {
      const kept = await addComment('climber', 'r1', 1);
      await comments().insertOne({
        uid: 'climber',
        cragId: 'roshka',
        routeId: 'r1',
        comment: 'Next day',
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
        updatedAt: new Date('2026-12-02T00:00:00.000Z'),
      });

      const res = await as(superadmin).get('/api/admin/activity?from=2026-12-01&to=2026-12-01');

      expect(res.body.items.map((item: ActivityItem) => item.id)).toEqual([kept]);
    });

    it('finds an author by their whole email, in any case', async () => {
      const own = await addComment('climber', 'r1', 1);
      await addComment('other', 'r1', 2);

      const res = await as(superadmin).get('/api/admin/activity?email=Climber%40Example.com');

      expect(res.status).toBe(200);
      expect(res.body.items.map((item: ActivityItem) => item.id)).toEqual([own]);
      expect(res.body.author).toMatchObject({ uid: 'climber', email: 'climber@example.com', commentCount: 1 });
    });

    it('says no account uses an email it cannot find, also a part of one', async () => {
      const res = await as(superadmin).get('/api/admin/activity?email=climber');

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'not_found', message: 'No account uses that email' });
    });

    it('answers 502 when Auth cannot look up the email', async () => {
      setLogSink(() => undefined);
      const res = await as(server.appFor(SUPERADMIN, failingDirectory())).get('/api/admin/activity?email=a%40b.c');

      expect(res.status).toBe(502);
    });

    it('is for superadmins only', async () => {
      expect((await as(climber).get('/api/admin/activity')).status).toBe(403);
      expect((await request(climber).get('/api/admin/activity')).status).toBe(401);
    });

    it('rejects a cursor it did not give, unknown parameters, a bad date, and uid with email', async () => {
      expect((await as(superadmin).get('/api/admin/activity?cursor=nope')).status).toBe(400);
      expect((await as(superadmin).get('/api/admin/activity?filter=all')).status).toBe(400);
      expect((await as(superadmin).get('/api/admin/activity?limit=51')).status).toBe(400);
      expect((await as(superadmin).get('/api/admin/activity?from=yesterday')).status).toBe(400);
      const both = await as(superadmin).get('/api/admin/activity?uid=climber&email=climber%40example.com');
      expect(both.status).toBe(400);
      expect(both.body.message).toBe('email: give uid or email, not both');
    });
  });

  describe('POST /api/users/:uid/block', () => {
    it('blocks the user, deletes what they wrote, disables the account, and audits it', async () => {
      await addComment('climber', 'r1', 1);
      await addAscent('climber', 'r1', 2);
      await addComment('climber', 'r2', 3);
      const kept = await addComment('other', 'r1', 4);

      const res = await as(superadmin).post('/api/users/climber/block');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ uid: 'climber', deletedComments: 2, deletedAscents: 1, accountDisabled: true });
      expect(await comments().find().map((doc) => doc._id.toHexString()).toArray()).toEqual([kept]);
      expect(await ascents().countDocuments()).toBe(0);
      expect(switched).toEqual([['climber', true]]);
      expect(await profiles().findOne({ _id: 'climber' })).toMatchObject({
        name: 'Clara',
        blockedAt: expect.any(Date),
        blockedBy: 'boss',
      });
      const [entry] = await db.collection<AuditEntry>('audit_log').find().toArray();
      expect(entry).toMatchObject({
        action: 'user.block',
        actor: { type: 'user', uid: 'boss' },
        target: { type: 'user', id: 'climber', label: 'Clara' },
        meta: { deletedComments: 2, deletedAscents: 1, accountDisabled: true },
      });
      expect(entry.cragId).toBeUndefined();
    });

    it('refuses every write of a blocked user, and lets them delete their own', async () => {
      const own = await addComment('climber', 'r1', 1);
      await profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: at(5), blockedBy: 'boss' } });

      const refused = [
        await as(climber).post('/api/routes/r1/comments').send({ comment: 'Again' }),
        await as(climber).put(`/api/comments/${own}`).send({ comment: 'Edited' }),
        await as(climber).post('/api/routes/r1/ascents').send({ date: '2026-11-30', type: 'flash' }),
        await as(climber).put(`/api/ascents/${new BSON.ObjectId().toHexString()}`).send({ date: '2026-11-30', type: 'flash' }),
        await as(climber).put('/api/me/profile').send({ name: 'New name' }),
      ];

      for (const res of refused) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'blocked', message: 'This account is blocked' });
      }
      expect((await as(climber).delete(`/api/comments/${own}`)).status).toBe(204);
    });

    it('refuses a blocked owner\'s crag writes and deletes of other users\' posts', async () => {
      const othersComment = await addComment('other', 'r1', 1);
      const othersAscent = await addAscent('other', 'r1', 2);
      await db.collection('crag_members').insertOne({ cragId: 'roshka', userId: 'climber', role: 'owner' });
      await profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: at(5), blockedBy: 'boss' } });

      const refused = [
        await as(climber).patch('/api/crags/roshka').send({ version: 1, images: [] }),
        await as(climber).post('/api/crags/roshka/sectors').send({ name: 'New Wall' }),
        await as(climber).put('/api/crags/roshka/sectors/main').send({ version: 1, sector: { name: 'Main Wall' } }),
        await as(climber).patch('/api/crags/roshka/sectors/main').send({ version: 1, name: 'Renamed' }),
        await as(climber).delete('/api/crags/roshka/sectors/main?version=1'),
        await as(climber).post('/api/crags/roshka/images'),
        await as(climber).post('/api/crags/roshka/gallery'),
        await as(climber).put('/api/crags/roshka/members/other').send({ role: 'admin' }),
        await as(climber).delete('/api/crags/roshka/members/climber'),
        await as(climber).delete(`/api/comments/${othersComment}`),
        await as(climber).delete(`/api/ascents/${othersAscent}`),
      ];

      for (const res of refused) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'blocked', message: 'This account is blocked' });
      }
      expect(await comments().countDocuments({ uid: 'other' })).toBe(1);
      expect(await ascents().countDocuments({ uid: 'other' })).toBe(1);
      expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(1);
      expect(await db.collection('audit_log').countDocuments()).toBe(0);
    });

    it('lets an owner who is not blocked delete other users\' posts', async () => {
      const othersComment = await addComment('other', 'r1', 1);
      const othersAscent = await addAscent('other', 'r1', 2);
      await db.collection('crag_members').insertOne({ cragId: 'roshka', userId: 'climber', role: 'owner' });

      expect((await as(climber).delete(`/api/comments/${othersComment}`)).status).toBe(204);
      expect((await as(climber).delete(`/api/ascents/${othersAscent}`)).status).toBe(204);
    });

    it('blocks a user with no profile, labelled by email', async () => {
      await profiles().deleteMany({ _id: 'other' });

      expect((await as(superadmin).post('/api/users/other/block')).status).toBe(200);

      expect(await profiles().findOne({ _id: 'other' })).toMatchObject({ name: null, blockedBy: 'boss' });
      const [entry] = await db.collection<AuditEntry>('audit_log').find().toArray();
      expect(entry.target).toEqual({ type: 'user', id: 'other', label: 'other@example.com' });
    });

    it('names a profile it creates with the Auth name, so it stays after an unblock', async () => {
      await profiles().deleteMany({ _id: 'climber' });

      expect((await as(superadmin).post('/api/users/climber/block')).status).toBe(200);
      expect(await profiles().findOne({ _id: 'climber' })).toMatchObject({ name: 'Auth Clara', blockedBy: 'boss' });
      expect((await as(superadmin).delete('/api/users/climber/block')).status).toBe(204);

      const res = await as(climber).post('/api/routes/r1/comments').send({ comment: 'Back' });

      expect(res.status).toBe(201);
      expect(res.body.author).toEqual({ uid: 'climber', name: 'Auth Clara' });
    });

    it('deletes a comment or an ascent saved after a block landed mid-request', async () => {
      const refused = [
        await as(blockedMidRequest()).post('/api/routes/r1/comments').send({ comment: 'Spam' }),
        await as(blockedMidRequest()).post('/api/routes/r1/ascents').send({ date: '2026-11-30', type: 'flash' }),
      ];

      for (const res of refused) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'blocked', message: 'This account is blocked' });
      }
      expect(await comments().countDocuments({ uid: 'climber' })).toBe(0);
      expect(await ascents().countDocuments({ uid: 'climber' })).toBe(0);
    });

    it('still blocks when Auth cannot disable the account, and says so', async () => {
      const records: LogRecord[] = [];
      setLogSink((record) => records.push(record));
      await addComment('climber', 'r1', 1);

      const res = await as(server.appFor(SUPERADMIN, failingDirectory())).post('/api/users/climber/block');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ uid: 'climber', deletedComments: 1, deletedAscents: 0, accountDisabled: false });
      expect((await profiles().findOne({ _id: 'climber' }))?.blockedAt).toEqual(expect.any(Date));
      expect(records.some((record) => record.message === 'Failed to disable the Firebase account of a blocked user'))
        .toBe(true);
    });

    it('refuses to block the caller\'s own account', async () => {
      const res = await as(superadmin).post('/api/users/boss/block');

      expect(res.status).toBe(400);
      expect(switched).toEqual([]);
    });

    it('is for superadmins only', async () => {
      expect((await as(climber).post('/api/users/other/block')).status).toBe(403);
      expect(await profiles().findOne({ _id: 'other', blockedAt: { $exists: true } })).toBeNull();
    });
  });

  describe('DELETE /api/users/:uid/block', () => {
    beforeEach(async () => {
      await profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: at(5), blockedBy: 'boss' } });
    });

    it('enables the account, clears the block, and audits it', async () => {
      const res = await as(superadmin).delete('/api/users/climber/block');

      expect(res.status).toBe(204);
      expect(switched).toEqual([['climber', false]]);
      const profile = await profiles().findOne({ _id: 'climber' });
      expect(profile?.blockedAt).toBeUndefined();
      expect(profile?.blockedBy).toBeUndefined();
      const [entry] = await db.collection<AuditEntry>('audit_log').find().toArray();
      expect(entry).toMatchObject({ action: 'user.unblock', target: { type: 'user', id: 'climber', label: 'Clara' } });
      expect((await as(climber).post('/api/routes/r1/comments').send({ comment: 'Back' })).status).toBe(201);
    });

    it('leaves the user blocked when Auth cannot enable the account', async () => {
      setLogSink(() => undefined);
      const res = await as(server.appFor(SUPERADMIN, failingDirectory())).delete('/api/users/climber/block');

      expect(res.status).toBe(502);
      expect((await profiles().findOne({ _id: 'climber' }))?.blockedAt).toEqual(at(5));
      expect(await db.collection('audit_log').countDocuments()).toBe(0);
    });

    it('is for superadmins only', async () => {
      expect((await as(climber).delete('/api/users/climber/block')).status).toBe(403);
    });

    it('refuses a blocked superadmin, so they cannot unblock their own account', async () => {
      await profiles().insertOne({
        _id: 'boss',
        name: 'Boss',
        createdAt: UPDATED,
        updatedAt: UPDATED,
        blockedAt: at(6),
        blockedBy: 'another-boss',
      });

      const refused = [
        await as(superadmin).delete('/api/users/boss/block'),
        await as(superadmin).delete('/api/users/climber/block'),
        await as(superadmin).post('/api/users/other/block'),
        await as(superadmin).post('/api/crags').send({ name: 'New crag' }),
      ];

      for (const res of refused) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'blocked', message: 'This account is blocked' });
      }
      expect(switched).toEqual([]);
      expect((await profiles().findOne({ _id: 'boss' }))?.blockedAt).toEqual(at(6));
      expect((await profiles().findOne({ _id: 'climber' }))?.blockedAt).toEqual(at(5));
    });
  });
});
