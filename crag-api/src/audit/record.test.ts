import type { AuditEntry } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import type { Express, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../http/app';
import { IMAGE_FIELD_NAME } from '../images/topoImages';
import { setLogSink, type LogRecord } from '../log/logger';
import { PNG_1X1, TEST_EMAIL, TEST_TOKEN, useApiServer } from '../test/apiServer';
import type { AuthCaller } from '../types';
import { recordAudit } from './record';

const CALLER: AuthCaller = { uid: 'editor', email: 'editor@example.com', emailVerified: true, superadmin: false };

function bindFrom(target: object, prop: string | symbol): unknown {
  const value: unknown = Reflect.get(target, prop, target);
  return typeof value === 'function' ? value.bind(target) : value;
}

/** A Db that saves inserted audit entries in `saved`, for tests without MongoDB. */
function fakeDb(saved: AuditEntry[]): Db {
  const collection = { insertOne: async (entry: AuditEntry) => { saved.push(entry); } };
  return { collection: () => collection } as unknown as Db;
}

/** `db` with every `audit_log` insert failing. */
function withFailingAuditLog(db: Db): Db {
  return new Proxy(db, {
    get(target, prop) {
      if (prop !== 'collection') return bindFrom(target, prop);
      return (name: string) => {
        const collection = target.collection(name);
        if (name !== 'audit_log') return collection;
        return new Proxy(collection, {
          get(col, colProp) {
            if (colProp !== 'insertOne') return bindFrom(col, colProp);
            return async () => {
              throw new Error('audit_log is down');
            };
          },
        });
      };
    },
  });
}

async function record(
  input: Parameters<typeof recordAudit>[3],
  caller: AuthCaller = CALLER,
): Promise<{ entry: AuditEntry; res: Response }> {
  const saved: AuditEntry[] = [];
  const res = { locals: {} } as Response;
  await recordAudit(fakeDb(saved), { caller } as Request, res, input);
  expect(saved).toHaveLength(1);
  return { entry: saved[0]!, res };
}

describe('recordAudit', () => {
  afterEach(() => setLogSink(null));

  it('stores changes and both versions for an update', async () => {
    const { entry, res } = await record({
      action: 'sector.update',
      cragId: 'roshka',
      target: { type: 'sector', id: 's1', label: 'Cave' },
      before: { name: 'Main Wall', version: 3 },
      after: { name: 'Cave', version: 4 },
    });
    expect(entry).toEqual({
      ts: expect.any(Date),
      action: 'sector.update',
      actor: { type: 'user', uid: 'editor', email: 'editor@example.com', superadmin: false },
      cragId: 'roshka',
      target: { type: 'sector', id: 's1', label: 'Cave' },
      versions: { before: 3, after: 4 },
      changes: [{ op: 'set', field: 'name', before: 'Main Wall', after: 'Cave' }],
    });
    expect(res.locals.auditRecorded).toBe(true);
  });

  it('records the actor email in lowercase, so the email filter matches it exactly', async () => {
    const { entry } = await record(
      { action: 'member.upsert', target: { type: 'member', id: 'u1' }, after: { role: 'admin' } },
      { ...CALLER, email: 'Editor@Example.COM' },
    );
    expect(entry.actor).toEqual({ type: 'user', uid: 'editor', email: 'editor@example.com', superadmin: false });
  });

  it('stores a snapshot for a create or a delete', async () => {
    const created = await record({
      action: 'member.upsert', target: { type: 'member', id: 'u1' }, after: { role: 'admin' },
    });
    expect(created.entry.snapshot).toEqual({ role: 'admin' });
    expect(created.entry).not.toHaveProperty('changes');
    expect(created.entry).not.toHaveProperty('versions');

    const deleted = await record({
      action: 'member.delete', target: { type: 'member', id: 'u1' }, before: { role: 'admin' },
    });
    expect(deleted.entry.snapshot).toEqual({ role: 'admin' });
  });

  it('keeps the small fields of a huge snapshot and marks it truncated', async () => {
    const { entry } = await record({
      action: 'crag.delete',
      target: { type: 'crag', id: 'roshka' },
      before: { cragName: 'Roshka', trails: 'x'.repeat(300 * 1024), version: 7 },
    });
    expect(entry.truncated).toBe(true);
    expect(entry.snapshot).toEqual({
      cragName: 'Roshka',
      trails: { omitted: true, bytes: 300 * 1024 + 2 },
      version: 7,
    });
  });

  it('keeps the field names and sizes of a snapshot whose small fields are still too large', async () => {
    const fields = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`f${i}`, 'x'.repeat(15 * 1024)]),
    );
    const { entry } = await record({
      action: 'sector.delete', target: { type: 'sector', id: 's1' }, before: fields,
    });
    expect(entry.truncated).toBe(true);
    expect(entry.snapshot).toEqual(Object.fromEntries(
      Object.keys(fields).map((name) => [name, { omitted: true, bytes: 15 * 1024 + 2 }]),
    ));
  });

  it('drops values but keeps field names when the changes are too large', async () => {
    const big = (n: number) => Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`f${i}`, `${n}`.repeat(15 * 1024)]),
    );
    const { entry } = await record({
      action: 'crag.update', target: { type: 'crag', id: 'roshka' }, before: big(1), after: big(2),
    });
    expect(entry.truncated).toBe(true);
    expect(entry.changes).toHaveLength(40);
    expect(entry.changes![0]).toEqual({
      op: 'set',
      field: 'f0',
      before: { omitted: true, bytes: 15 * 1024 + 2 },
      after: { omitted: true, bytes: 15 * 1024 + 2 },
    });
  });

  it('keeps the route sub-changes of a truncated entry', async () => {
    const route = (id: string, description: string) => ({ id, name: `Route ${id}`, description });
    const { entry } = await record({
      action: 'sector.update',
      target: { type: 'sector', id: 's1' },
      before: { routes: Array.from({ length: 20 }, (_, i) => route(`r${i}`, 'a'.repeat(15 * 1024))) },
      after: { routes: Array.from({ length: 20 }, (_, i) => route(`r${i}`, 'b'.repeat(15 * 1024))) },
    });
    expect(entry.truncated).toBe(true);
    expect(entry.subChanges).toHaveLength(20);
    expect(entry.subChanges![0]).toEqual({ action: 'route.update', id: 'r0', label: 'Route r0' });
  });

  it('logs an error and returns when the insert fails', async () => {
    const records: LogRecord[] = [];
    setLogSink((logged) => records.push(logged));
    const db = { collection: () => ({ insertOne: async () => { throw new Error('down'); } }) } as unknown as Db;
    const res = { locals: {} } as Response;

    await recordAudit(db, { caller: CALLER } as Request, res, {
      action: 'sector.delete', cragId: 'roshka', target: { type: 'sector', id: 's1' }, before: { name: 'A' },
    });

    expect(records).toEqual([expect.objectContaining({
      severity: 'ERROR',
      message: 'Failed to write an audit entry',
      fields: { action: 'sector.delete', cragId: 'roshka', targetId: 's1' },
    })]);
    expect(res.locals.auditRecorded).toBe(true);
  });
});

describe('audit entries from the API', () => {
  const server = useApiServer();
  const { write } = server;
  let db!: Db;
  let app!: Express;

  beforeAll(() => {
    db = server.db;
    app = server.app;
  });

  afterEach(() => setLogSink(null));

  async function entries(): Promise<AuditEntry[]> {
    return db.collection<AuditEntry>('audit_log')
      .find({}, { projection: { _id: 0 } })
      .sort({ ts: 1, _id: 1 })
      .toArray();
  }

  it('records each crag change with the caller', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await write().patch('/api/crags/roshka').send({
      version: 1,
      description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    });
    await write().patch('/api/crags/roshka/settings').send({ version: 2, name: 'Roshka Valley' });
    await write().put('/api/crags/roshka/members/owner-a').send({ role: 'owner' });
    expect((await write().delete('/api/crags/roshka')).status).toBe(204);

    const log = await entries();
    expect(log.map((entry) => entry.action)).toEqual([
      'crag.create', 'crag.update', 'crag.settings', 'member.upsert', 'crag.delete',
    ]);
    for (const entry of log) {
      expect(entry.actor).toEqual({ type: 'user', uid: 'test-user', email: TEST_EMAIL, superadmin: true });
      expect(entry.cragId).toBe('roshka');
      expect(entry.requestId).toEqual(expect.any(String));
    }
    const [created, updated, settings, , deleted] = log;
    expect(created!.target).toEqual({ type: 'crag', id: 'roshka', label: 'Roshka' });
    expect(created!.snapshot).toMatchObject({ id: 'roshka', cragName: 'Roshka', version: 1 });
    expect(updated!.versions).toEqual({ before: 1, after: 2 });
    expect(updated!.changes).toEqual([{
      op: 'set',
      field: 'description',
      before: [],
      after: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    }]);
    expect(settings!.changes).toEqual([
      { op: 'set', field: 'cragName', before: 'Roshka', after: 'Roshka Valley' },
    ]);
    expect(deleted!.target).toEqual({ type: 'crag', id: 'roshka', label: 'Roshka Valley' });
    expect(deleted!.snapshot).toMatchObject({
      cragName: 'Roshka Valley',
      version: 3,
      members: [{ userId: 'owner-a', role: 'owner' }],
    });
  });

  it('keeps the externalId of a deleted extracted crag, which the API leaves out', async () => {
    await write().post('/api/crags').send({
      id: 'roshka', name: 'Roshka', source: 'external', externalId: '35366',
    });
    expect((await write().delete('/api/crags/roshka')).status).toBe(204);

    const [created, deleted] = await entries();
    expect(created!.snapshot).not.toHaveProperty('externalId');
    expect(deleted!.snapshot).toMatchObject({ id: 'roshka', source: 'external', externalId: '35366' });
  });

  it('records sector changes, with one edited route as one small change', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write().post('/api/crags/roshka/sectors').send({
      name: 'Main Wall',
      geo: null,
      routes: [{ name: 'Classic', grade: '6a' }, { name: 'Arete', grade: '7a' }],
    });
    const sectorId = created.body.id as string;
    const [classic, arete] = created.body.routes as Array<{ id: string }>;
    await write().patch(`/api/crags/roshka/sectors/${sectorId}`).send({
      version: 1,
      routes: [{ ...classic, grade: '6b' }, arete],
    });
    await write().put(`/api/crags/roshka/sectors/${sectorId}`).send({ version: 2, name: 'Cave', geo: null });
    await write().delete(`/api/crags/roshka/sectors/${sectorId}?version=3`);

    const log = (await entries()).filter((entry) => entry.target.type === 'sector');
    expect(log.map((entry) => entry.action)).toEqual([
      'sector.create', 'sector.update', 'sector.replace', 'sector.delete',
    ]);
    const [create, update, replace, remove] = log;
    expect(create!.target).toEqual({ type: 'sector', id: sectorId, label: 'Main Wall' });
    expect(create!.snapshot).toMatchObject({ name: 'Main Wall', version: 1 });
    expect(update!.changes).toEqual([{
      op: 'changed',
      field: 'routes',
      key: classic!.id,
      label: 'Classic',
      fields: { grade: { before: '6a', after: '6b' } },
    }]);
    expect(replace!.versions).toEqual({ before: 2, after: 3 });
    expect(replace!.changes).toContainEqual({ op: 'set', field: 'name', before: 'Main Wall', after: 'Cave' });
    expect(remove!.target).toEqual({ type: 'sector', id: sectorId, label: 'Cave' });
    expect(remove!.snapshot).toMatchObject({ name: 'Cave', version: 3 });
  });

  it('names the routes each sector write added, edited, or removed', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write().post('/api/crags/roshka/sectors').send({
      name: 'Main Wall',
      geo: null,
      routes: [{ name: 'Classic', grade: '6a' }, { name: 'Arete', grade: '7a' }],
    });
    const sectorId = created.body.id as string;
    const [classic, arete] = created.body.routes as Array<{ id: string }>;
    const patched = await write().patch(`/api/crags/roshka/sectors/${sectorId}`).send({
      version: 1,
      routes: [{ ...classic, grade: '6b' }, { name: 'Roof', grade: '6c' }],
    });
    const roof = (patched.body.routes as Array<{ id: string; name: string }>).find((route) => route.name === 'Roof');
    await write().patch(`/api/crags/roshka/sectors/${sectorId}`).send({ version: 2, name: 'Cave' });
    await write().delete(`/api/crags/roshka/sectors/${sectorId}?version=3`);

    const [create, edit, rename, remove] = (await entries()).filter((entry) => entry.target.type === 'sector');
    expect(create!.subChanges).toEqual([
      { action: 'route.create', id: classic!.id, label: 'Classic' },
      { action: 'route.create', id: arete!.id, label: 'Arete' },
    ]);
    expect(edit!.subChanges).toEqual([
      { action: 'route.delete', id: arete!.id, label: 'Arete' },
      { action: 'route.update', id: classic!.id, label: 'Classic' },
      { action: 'route.create', id: roof!.id, label: 'Roof' },
    ]);
    // The rename copies the sector name onto each route, which the diff skips.
    expect(rename).not.toHaveProperty('subChanges');
    expect(remove!.subChanges).toEqual([
      { action: 'route.delete', id: classic!.id, label: 'Classic' },
      { action: 'route.delete', id: roof!.id, label: 'Roof' },
    ]);
  });

  it('records role changes and removals', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await write().put('/api/crags/roshka/members/friend').send({ role: 'admin' });
    await write().put('/api/crags/roshka/members/friend').send({ role: 'owner' });
    await write().delete('/api/crags/roshka/members/friend');

    const log = (await entries()).filter((entry) => entry.target.type === 'member');
    expect(log.map(({ action, snapshot, changes }) => ({ action, snapshot, changes }))).toEqual([
      { action: 'member.upsert', snapshot: { role: 'admin' }, changes: undefined },
      {
        action: 'member.upsert',
        snapshot: undefined,
        changes: [{ op: 'set', field: 'role', before: 'admin', after: 'owner' }],
      },
      { action: 'member.delete', snapshot: { role: 'owner' }, changes: undefined },
    ]);
    expect(log[0]!.target).toEqual({ type: 'member', id: 'friend' });
  });

  it('records uploads with their sizes', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const topo = await write()
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.png', contentType: 'image/png' });
    const photo = await write()
      .post('/api/crags/roshka/gallery')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.png', contentType: 'image/png' });

    const log = (await entries()).filter((entry) => entry.target.type === 'image');
    expect(log).toEqual([
      expect.objectContaining({
        action: 'image.upload',
        target: { type: 'image', id: topo.body.imageFile },
        meta: {
          storagePath: topo.body.storagePath,
          converted: true,
          uploadedBytes: PNG_1X1.length,
          fullBytes: expect.any(Number),
          thumbBytes: expect.any(Number),
        },
      }),
      expect.objectContaining({
        action: 'gallery.upload',
        target: { type: 'image', id: photo.body.imageFile },
        meta: {
          uploadedBytes: PNG_1X1.length,
          fullBytes: expect.any(Number),
          thumbBytes: expect.any(Number),
        },
      }),
    ]);
  });

  it('records nothing for reads or for writes that fail', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('audit_log').deleteMany({});

    await request(app).get('/api/crags/roshka');
    expect((await write().patch('/api/crags/roshka').send({ version: 5, trails: [] })).status).toBe(409);
    expect((await write().post('/api/crags/roshka/sectors').send({ name: '' })).status).toBe(400);
    expect((await request(app).delete('/api/crags/roshka')).status).toBe(401);
    expect((await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' })).status).toBe(409);

    expect(await entries()).toEqual([]);
  });

  it('gives the entry the request id from the response header', async () => {
    const res = await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const [entry] = await entries();
    expect(entry!.requestId).toBe(res.headers['x-request-id']);
  });

  it('still saves the change and answers 2xx when the audit insert fails', async () => {
    const records: LogRecord[] = [];
    setLogSink((logged) => records.push(logged));
    const failingApp = createApp(withFailingAuditLog(db), { auth: server.auth });

    const res = await request(failingApp)
      .post('/api/crags')
      .set({ Authorization: `Bearer ${TEST_TOKEN}` })
      .send({ name: 'Roshka', id: 'roshka' });

    expect(res.status).toBe(201);
    expect(await db.collection('crags').countDocuments({ _id: 'roshka' } as object)).toBe(1);
    expect(await entries()).toEqual([]);
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'ERROR',
      message: 'Failed to write an audit entry',
      error: expect.objectContaining({ message: 'audit_log is down' }),
    }));
    expect(records.map((logged) => logged.message)).not.toContain('A change was saved without an audit entry');
  });
});
