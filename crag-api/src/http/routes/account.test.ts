import { CRAG_DATA_PROTOCOL, PROFILE_NAME_MAX_LENGTH } from '@crag-to-all/shared-crag';
import type { CragDocument, Db, SectorDocument, UserProfileDocument } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../../log/logger';
import { useApiServer } from '../../test/apiServer';
import type { AuthCaller, AuthDirectory } from '../../types';
import { createApp } from '../app';

const CLIMBER: AuthCaller = {
  uid: 'climber',
  email: 'climber@example.com',
  emailVerified: true,
  name: 'Clara Climber',
  superadmin: false,
};
const WRITTEN = new Date('2026-11-01T10:00:00.000Z');
const USER_COLLECTIONS = ['ascents', 'route_comments', 'crag_members', 'user_profiles'] as const;

function bindFrom(target: object, prop: string | symbol): unknown {
  const value: unknown = Reflect.get(target, prop, target);
  return typeof value === 'function' ? value.bind(target) : value;
}

/** Runs `between` once, right before the API first calls `method` on the collection. */
function beforeCall(db: Db, name: string, method: string, between: () => Promise<unknown>): Db {
  const collection = db.collection(name);
  let pending = true;
  const racy = new Proxy(collection, {
    get(target, prop) {
      const original = bindFrom(target, prop);
      if (prop !== method) return original;
      return async (...args: unknown[]) => {
        if (pending) {
          pending = false;
          await between();
        }
        return (original as (...rest: unknown[]) => Promise<unknown>)(...args);
      };
    },
  });
  return new Proxy(db, {
    get(target, prop) {
      if (prop !== 'collection') return bindFrom(target, prop);
      return (wanted: string) => (wanted === name ? racy : target.collection(wanted));
    },
  });
}

interface RecordingDirectory extends AuthDirectory {
  names: Map<string, string | null>;
  deletedUids: string[];
}

function recordingDirectory(): RecordingDirectory {
  const names = new Map<string, string | null>();
  const deletedUids: string[] = [];
  return {
    names,
    deletedUids,
    async findByEmail() {
      return null;
    },
    async getByUids() {
      return [];
    },
    async setName(uid, name) {
      names.set(uid, name);
    },
    async setDisabled() {},
    async deleteUser(uid) {
      deletedUids.push(uid);
    },
  };
}

describe('account routes', () => {
  const server = useApiServer();
  let db!: Db;
  let accounts!: RecordingDirectory;

  beforeAll(() => {
    db = server.db;
  });

  beforeEach(() => {
    accounts = recordingDirectory();
  });

  afterEach(() => setLogSink(null));

  function profiles() {
    return db.collection<UserProfileDocument>('user_profiles');
  }

  describe('PUT /api/me/profile', () => {
    let climber!: Express;

    beforeEach(() => {
      climber = server.appFor(CLIMBER, accounts);
    });

    function save(app: Express, body: unknown) {
      return request(app).put('/api/me/profile').set({ Authorization: 'Bearer any' }).send(body as object);
    }

    it('needs a sign-in', async () => {
      expect((await request(server.app).put('/api/me/profile').send({ name: 'Ada' })).status).toBe(401);
    });

    it('saves the trimmed name in Auth and in the profile, with no audit entry', async () => {
      const records: LogRecord[] = [];
      setLogSink((record) => records.push(record));

      const res = await save(climber, { name: '  Clara C.  ' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ name: 'Clara C.' });
      expect(accounts.names.get('climber')).toBe('Clara C.');
      expect(await profiles().findOne({ _id: 'climber' })).toMatchObject({ name: 'Clara C.' });
      expect(await db.collection('audit_log').countDocuments()).toBe(0);
      expect(records.map((record) => record.message)).not.toContain('A change was saved without an audit entry');
    });

    it('replaces a name taken from an earlier comment and keeps the profile\'s creation time', async () => {
      const createdAt = new Date('2026-01-01T00:00:00Z');
      await profiles().insertOne({ _id: 'climber', name: 'From Token', createdAt, updatedAt: createdAt });

      expect((await save(climber, { name: 'Chosen' })).status).toBe(200);

      const profile = await profiles().findOne({ _id: 'climber' });
      expect(profile).toMatchObject({ name: 'Chosen', createdAt });
      expect(profile?.updatedAt.getTime()).toBeGreaterThan(createdAt.getTime());
    });

    it('clears the name for a blank string or null', async () => {
      expect((await save(climber, { name: '   ' })).body).toEqual({ name: null });
      expect(accounts.names.get('climber')).toBeNull();
      expect((await save(climber, { name: null })).body).toEqual({ name: null });
      expect(await profiles().findOne({ _id: 'climber' })).toMatchObject({ name: null });
    });

    it('rejects a name that is too long, not a string, or a body with other fields', async () => {
      expect((await save(climber, { name: 'x'.repeat(PROFILE_NAME_MAX_LENGTH + 1) })).status).toBe(400);
      expect((await save(climber, { name: 42 })).status).toBe(400);
      expect((await save(climber, {})).status).toBe(400);
      expect((await save(climber, { name: 'Ada', email: 'a@b.co' })).status).toBe(400);
      expect(accounts.names.size).toBe(0);
      expect(await profiles().countDocuments()).toBe(0);
    });

    it('answers 503 when no Auth directory is configured', async () => {
      const res = await save(server.appFor(CLIMBER), { name: 'Ada' });

      expect(res.status).toBe(503);
      expect(res.body.error).toBe('accounts_unavailable');
      expect(await profiles().countDocuments()).toBe(0);
    });

    it('leaves the profile as it was when Auth fails', async () => {
      const failing = server.appFor(CLIMBER, {
        ...recordingDirectory(),
        async setName() {
          throw new Error('Auth is down');
        },
      });

      const res = await save(failing, { name: 'Ada' });

      expect(res.status).toBe(502);
      expect(res.body.error).toBe('accounts_failed');
      expect(await profiles().countDocuments()).toBe(0);
    });

    it('shows the new name on the author\'s comments', async () => {
      await db.collection<CragDocument>('crags').insertOne({
        _id: 'roshka',
        name: 'roshka',
        source: 'external',
        protocolVersion: CRAG_DATA_PROTOCOL,
        description: [],
        trails: [],
        markers: [],
        published: true,
        version: 1,
        updatedAt: WRITTEN,
      });
      await db.collection<SectorDocument>('sectors').insertOne({
        _id: 'main',
        cragId: 'roshka',
        name: 'Main Wall',
        geo: null,
        routes: [{ id: 'r1', name: 'Classic', grade: '6a', sectorName: 'Main Wall', description: '', tags: [], images: [] }],
        images: [],
        order: 0,
        version: 1,
        updatedAt: WRITTEN,
      });
      const posted = await request(climber)
        .post('/api/routes/r1/comments')
        .set({ Authorization: 'Bearer any' })
        .send({ comment: 'Hello' });
      expect(posted.body.author).toEqual({ uid: 'climber', name: 'Clara Climber' });

      await save(climber, { name: 'Clara C.' });

      const res = await request(server.app).get('/api/routes/r1/comments');
      expect(res.body.comments[0].author).toEqual({ uid: 'climber', name: 'Clara C.' });
    });
  });

  describe('DELETE /api/me', () => {
    beforeEach(async () => {
      for (const uid of ['climber', 'other']) {
        await db.collection('ascents').insertOne({ uid, routeId: 'r1', updatedAt: WRITTEN });
        await db.collection('route_comments').insertOne({ uid, routeId: 'r1', updatedAt: WRITTEN });
        await db.collection('crag_members').insertOne({ cragId: 'roshka', userId: uid, role: 'admin' });
        await profiles().insertOne({ _id: uid, name: uid, createdAt: WRITTEN, updatedAt: WRITTEN });
        await db.collection('audit_log').insertMany([
          {
            ts: WRITTEN,
            action: 'crag.update',
            actor: { type: 'user', uid, email: `${uid}@example.com`, superadmin: false },
            target: { type: 'crag', id: 'roshka', label: 'Roshka' },
          },
          {
            ts: WRITTEN,
            action: 'user.unblock',
            actor: { type: 'user', uid: 'boss', email: 'boss@example.com', superadmin: true },
            target: { type: 'user', id: uid, label: `${uid}@example.com` },
          },
        ]);
      }
    });

    function deleteMe(app: Express) {
      return request(app).delete('/api/me').set({ Authorization: 'Bearer any' });
    }

    function saveName(app: Express) {
      return request(app).put('/api/me/profile').set({ Authorization: 'Bearer any' }).send({ name: 'Ghost' });
    }

    function racyApp(racyDb: Db) {
      return createApp(racyDb, { auth: { verifyIdToken: async () => CLIMBER }, accounts });
    }

    async function insertRoute() {
      await db.collection<CragDocument>('crags').insertOne({
        _id: 'roshka',
        name: 'roshka',
        source: 'external',
        protocolVersion: CRAG_DATA_PROTOCOL,
        description: [],
        trails: [],
        markers: [],
        published: true,
        version: 1,
        updatedAt: WRITTEN,
      });
      await db.collection<SectorDocument>('sectors').insertOne({
        _id: 'main',
        cragId: 'roshka',
        name: 'Main Wall',
        geo: null,
        routes: [{ id: 'r1', name: 'Classic', grade: '6a', sectorName: 'Main Wall', description: '', tags: [], images: [] }],
        images: [],
        order: 0,
        version: 1,
        updatedAt: WRITTEN,
      });
    }

    async function countsOf(uid: string): Promise<number[]> {
      return Promise.all(USER_COLLECTIONS.map((name) => (
        db.collection(name).countDocuments({ $or: [{ uid }, { userId: uid }, { _id: uid as never }] })
      )));
    }

    async function expectNothingDeleted() {
      expect(await countsOf('climber')).toEqual([1, 1, 1, 1]);
      expect(accounts.deletedUids).toEqual([]);
    }

    it('needs a sign-in', async () => {
      expect((await request(server.app).delete('/api/me')).status).toBe(401);
      await expectNothingDeleted();
    });

    it('deletes the caller\'s data and account, and nobody else\'s', async () => {
      const res = await deleteMe(server.appFor(CLIMBER, accounts));

      expect(res.status).toBe(204);
      expect(await countsOf('climber')).toEqual([0, 0, 0, 0]);
      expect(await countsOf('other')).toEqual([1, 1, 1, 1]);
      expect(accounts.deletedUids).toEqual(['climber']);
    });

    it('keeps the audit entries but takes the caller\'s email and name out', async () => {
      await deleteMe(server.appFor(CLIMBER, accounts));

      const log = db.collection('audit_log');
      expect(await log.countDocuments()).toBe(4);
      expect(await log.findOne({ 'actor.uid': 'climber' })).toMatchObject({
        actor: { uid: 'climber', email: null },
        target: { label: 'Roshka' },
      });
      expect((await log.findOne({ 'target.id': 'climber' }))?.target).toEqual({ type: 'user', id: 'climber' });
      expect(await log.findOne({ 'actor.uid': 'other' })).toMatchObject({ actor: { email: 'other@example.com' } });
      expect(await log.findOne({ 'target.id': 'other' })).toMatchObject({ target: { label: 'other@example.com' } });
    });

    it('takes the caller\'s name and text out of the copies of posts a moderator deleted', async () => {
      const log = db.collection('audit_log');
      const actor = { type: 'user', uid: 'boss', email: 'boss@example.com', superadmin: true };
      await log.insertMany(['climber', 'other'].flatMap((uid) => [
        {
          ts: WRITTEN,
          action: 'comment.delete',
          actor,
          target: { type: 'comment', id: `comment-${uid}`, label: 'Classic' },
          snapshot: { id: `comment-${uid}`, routeId: 'r1', comment: 'Spam', author: { uid, name: uid } },
        },
        {
          ts: WRITTEN,
          action: 'ascent.delete',
          actor,
          target: { type: 'ascent', id: `ascent-${uid}`, label: 'Classic' },
          snapshot: { uid, id: `ascent-${uid}`, type: 'flash', comment: 'Spam' },
        },
      ]));

      await deleteMe(server.appFor(CLIMBER, accounts));

      const snapshotOf = async (id: string) => (await log.findOne({ 'target.id': id }))?.snapshot;
      expect(await snapshotOf('comment-climber')).toEqual({
        id: 'comment-climber',
        routeId: 'r1',
        author: { uid: 'climber', name: null },
      });
      expect(await snapshotOf('ascent-climber')).toEqual({ uid: 'climber', id: 'ascent-climber', type: 'flash' });
      expect(await snapshotOf('comment-other')).toMatchObject({ comment: 'Spam', author: { name: 'other' } });
      expect(await snapshotOf('ascent-other')).toMatchObject({ comment: 'Spam' });
    });

    it('logs the counts without the email', async () => {
      const level = process.env.LOG_LEVEL;
      process.env.LOG_LEVEL = 'info';
      const records: LogRecord[] = [];
      setLogSink((record) => records.push(record));
      try {
        await deleteMe(server.appFor(CLIMBER, accounts));
      } finally {
        if (level === undefined) delete process.env.LOG_LEVEL;
        else process.env.LOG_LEVEL = level;
      }

      const messages = records.map((record) => record.message);
      expect(messages).toContain('Deleted a user account');
      expect(messages).not.toContain('A change was saved without an audit entry');
      expect(JSON.stringify(records)).not.toContain('climber@example.com');
    });

    it('refuses a superadmin', async () => {
      const res = await deleteMe(server.appFor({ ...CLIMBER, superadmin: true }, accounts));

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('superadmin_account');
      await expectNothingDeleted();
    });

    it('refuses a blocked user, so the block stays', async () => {
      await profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: WRITTEN, blockedBy: 'boss' } });

      const res = await deleteMe(server.appFor(CLIMBER, accounts));

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('blocked');
      await expectNothingDeleted();
    });

    it('refuses writes from a token that outlives the account, but not a second delete', async () => {
      const app = server.appFor(CLIMBER, accounts);
      await insertRoute();
      await deleteMe(app);

      const refused = [
        await request(app).post('/api/routes/r1/comments').set({ Authorization: 'Bearer any' }).send({ comment: 'Hi' }),
        await saveName(app),
      ];
      for (const res of refused) {
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('account_deleted');
      }
      expect(await countsOf('climber')).toEqual([0, 0, 0, 0]);
      expect((await deleteMe(app)).status).toBe(204);
    });

    it.each([
      ['route_comments', '/api/routes/r1/comments', { comment: 'Hi' }],
      ['ascents', '/api/routes/r1/ascents', { date: '2026-11-02', type: 'flash' }],
    ])('undoes a write to %s that was running during the delete', async (name, path, body) => {
      await insertRoute();
      const app = racyApp(beforeCall(db, name, 'insertOne', () => deleteMe(server.appFor(CLIMBER, accounts))));

      const res = await request(app).post(path).set({ Authorization: 'Bearer any' }).send(body);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('account_deleted');
      expect(accounts.deletedUids).toEqual(['climber']);
      expect(await countsOf('climber')).toEqual([0, 0, 0, 0]);
    });

    it('keeps the account of a user blocked during the delete', async () => {
      const app = racyApp(beforeCall(db, 'user_profiles', 'deleteOne', () => (
        profiles().updateOne({ _id: 'climber' }, { $set: { blockedAt: WRITTEN, blockedBy: 'boss' } })
      )));

      const res = await deleteMe(app);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('blocked');
      expect(accounts.deletedUids).toEqual([]);
      expect((await profiles().findOne({ _id: 'climber' }))?.blockedAt).toEqual(WRITTEN);
      expect(await db.collection('deleted_accounts').countDocuments()).toBe(0);
    });

    it('answers 503 and deletes nothing when no Auth directory is configured', async () => {
      const res = await deleteMe(server.appFor(CLIMBER));

      expect(res.status).toBe(503);
      expect(res.body.error).toBe('accounts_unavailable');
      await expectNothingDeleted();
    });

    it('answers 502 when Auth fails, and a retry finishes', async () => {
      const failing: AuthDirectory = {
        ...recordingDirectory(),
        async deleteUser() {
          throw new Error('Auth is down');
        },
      };

      const failed = await deleteMe(server.appFor(CLIMBER, failing));
      expect(failed.status).toBe(502);
      expect(failed.body.error).toBe('account_not_deleted');
      // The account still exists, so it can write again.
      expect((await saveName(server.appFor(CLIMBER, accounts))).status).toBe(200);

      expect((await deleteMe(server.appFor(CLIMBER, accounts))).status).toBe(204);
      expect(accounts.deletedUids).toEqual(['climber']);
    });
  });
});
