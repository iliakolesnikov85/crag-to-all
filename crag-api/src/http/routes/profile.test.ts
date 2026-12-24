import { CRAG_DATA_PROTOCOL, PROFILE_NAME_MAX_LENGTH } from '@crag-to-all/shared-crag';
import type { CragDocument, Db, SectorDocument, UserProfileDocument } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
const UPDATED = new Date('2026-11-01T10:00:00.000Z');

interface RecordingDirectory extends AuthDirectory {
  names: Map<string, string | null>;
}

function recordingDirectory(): RecordingDirectory {
  const names = new Map<string, string | null>();
  return {
    names,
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
  };
}

describe('profile routes', () => {
  const server = useApiServer();
  let db!: Db;
  let accounts!: RecordingDirectory;
  let climber!: Express;

  beforeAll(() => {
    db = server.db;
  });

  beforeEach(() => {
    accounts = recordingDirectory();
    climber = server.appFor(CLIMBER, accounts);
  });

  afterEach(() => setLogSink(null));

  function save(app: Express, body: unknown) {
    return request(app).put('/api/me/profile').set({ Authorization: 'Bearer any' }).send(body as object);
  }

  function profiles() {
    return db.collection<UserProfileDocument>('user_profiles');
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
      updatedAt: UPDATED,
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
      updatedAt: UPDATED,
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
