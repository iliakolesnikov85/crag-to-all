import type { AuditEntry } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../../log/logger';
import { useApiServer } from '../../test/apiServer';
import type { AuthCaller, AuthDirectory } from '../../types';

const SUPERADMIN: AuthCaller = { uid: 'boss', email: 'boss@example.com', emailVerified: true, superadmin: true };
const OWNER: AuthCaller = { uid: 'owner', email: 'owner@example.com', emailVerified: true, superadmin: false };

function entry(minute: number, fields: Partial<AuditEntry> = {}): AuditEntry {
  return {
    ts: new Date(Date.UTC(2026, 11, 1, 8, minute)),
    action: 'sector.update',
    actor: { type: 'user', uid: 'owner', email: 'owner@example.com', superadmin: false },
    cragId: 'roshka',
    target: { type: 'sector', id: `sector-${minute}`, label: `Sector ${minute}` },
    changes: [{ op: 'set', field: 'name', before: 'A', after: 'B' }],
    ...fields,
  };
}

const directory: AuthDirectory = {
  async findByEmail() {
    return null;
  },
  async getByUids(uids) {
    return uids
      .filter((uid) => uid === 'owner')
      .map((uid) => ({ uid, email: 'owner@new.example.com', emailVerified: true, name: 'Olga Owner', disabled: false }));
  },
  async setName() {},
  async setDisabled() {},
  async deleteUser() {},
};

describe('GET /api/audit', () => {
  const server = useApiServer();
  let db!: Db;

  beforeAll(() => {
    db = server.db;
  });

  afterEach(() => setLogSink(null));

  async function seed(entries: AuditEntry[]): Promise<void> {
    await db.collection<AuditEntry>('audit_log').insertMany(entries.map((item) => ({ ...item })));
  }

  async function addMember(cragId: string, userId: string, role: 'owner' | 'admin'): Promise<void> {
    await db.collection('crag_members').insertOne({ cragId, userId, role });
  }

  function list(query = '', accounts: AuthDirectory | undefined = directory, caller: AuthCaller = SUPERADMIN) {
    return request(server.appFor(caller, accounts))
      .get(`/api/audit${query}`)
      .set({ Authorization: 'Bearer any' });
  }

  async function minutesFor(caller: AuthCaller, query = ''): Promise<number[]> {
    const res = await list(query, directory, caller);
    expect(res.status).toBe(200);
    return (res.body.entries as Array<{ ts: string }>).map((item) => new Date(item.ts).getUTCMinutes());
  }

  it('needs a signed-in superadmin, owner, or admin', async () => {
    expect((await request(server.app).get('/api/audit')).status).toBe(401);
    expect((await list('', directory, OWNER)).status).toBe(403);
  });

  it('shows an owner or admin the entries of their own crags only', async () => {
    await seed([entry(1), entry(2, { cragId: 'other' }), entry(3, { cragId: 'third' }), entry(4)]);
    await addMember('roshka', OWNER.uid, 'owner');
    await addMember('third', OWNER.uid, 'admin');

    expect(await minutesFor(OWNER)).toEqual([4, 3, 1]);
    expect(await minutesFor(OWNER, '?cragId=roshka')).toEqual([4, 1]);
    expect(await minutesFor(OWNER, '?cragId=third')).toEqual([3]);
    expect(await minutesFor(SUPERADMIN)).toEqual([4, 3, 2, 1]);
  });

  it('forbids an owner a crag they do not manage, whether or not it exists', async () => {
    await seed([entry(1, { cragId: 'other' })]);
    await addMember('roshka', OWNER.uid, 'owner');

    expect((await list('?cragId=other', directory, OWNER)).status).toBe(403);
    expect((await list('?cragId=missing', directory, OWNER)).status).toBe(403);
  });

  it('pages within an owner\'s crags', async () => {
    await seed([entry(1), entry(2, { cragId: 'other' }), entry(3), entry(4, { cragId: 'other' }), entry(5)]);
    await addMember('roshka', OWNER.uid, 'admin');

    const first = await list('?limit=2', directory, OWNER);
    expect(first.status).toBe(200);
    expect(first.body.entries).toHaveLength(2);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await list(`?limit=2&cursor=${first.body.nextCursor}`, directory, OWNER);
    expect(second.status).toBe(200);
    const minutes = [...first.body.entries, ...second.body.entries]
      .map((item: { ts: string }) => new Date(item.ts).getUTCMinutes());
    expect(minutes).toEqual([5, 3, 1]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('filters by the recorded actor email, whole address in any case', async () => {
    await seed([
      entry(1),
      entry(2, { actor: { type: 'user', uid: 'mixed', email: 'mixed.case@example.com', superadmin: false } }),
      entry(3, { actor: { type: 'user', uid: 'nomail', email: null, superadmin: false } }),
    ]);

    expect(await minutesFor(SUPERADMIN, '?email=Mixed.Case@Example.com')).toEqual([2]);
    expect(await minutesFor(SUPERADMIN, '?email=OWNER@EXAMPLE.COM')).toEqual([1]);
    expect(await minutesFor(SUPERADMIN, '?email=owner@example')).toEqual([]);
    expect(await minutesFor(SUPERADMIN, '?email=.*')).toEqual([]);
  });

  it('lists entries newest first with the actor\'s current profile', async () => {
    await seed([
      entry(1),
      entry(2, {
        action: 'crag.settings',
        actor: { type: 'user', uid: 'gone', email: 'gone@example.com', superadmin: true },
        target: { type: 'crag', id: 'roshka' },
      }),
    ]);

    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.entries).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        ts: '2026-12-01T08:02:00.000Z',
        action: 'crag.settings',
        actorAccount: null,
      }),
      {
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        ts: '2026-12-01T08:01:00.000Z',
        action: 'sector.update',
        actor: { type: 'user', uid: 'owner', email: 'owner@example.com', superadmin: false },
        cragId: 'roshka',
        target: { type: 'sector', id: 'sector-1', label: 'Sector 1' },
        changes: [{ op: 'set', field: 'name', before: 'A', after: 'B' }],
        actorAccount: { email: 'owner@new.example.com', name: 'Olga Owner' },
      },
    ]);
  });

  it('filters by crag, user, action, target, and time', async () => {
    await seed([
      entry(1),
      entry(2, { cragId: 'other' }),
      entry(3, { actor: { type: 'user', uid: 'boss', email: null, superadmin: true } }),
      entry(4, { action: 'sector.delete' }),
      entry(5, { target: { type: 'sector', id: 'main-wall' } }),
    ]);
    const minutes = async (query: string) => {
      const res = await list(query);
      expect(res.status).toBe(200);
      return (res.body.entries as Array<{ ts: string }>).map((item) => new Date(item.ts).getUTCMinutes());
    };

    expect(await minutes('?cragId=other')).toEqual([2]);
    expect(await minutes('?uid=boss')).toEqual([3]);
    expect(await minutes('?action=sector.delete')).toEqual([4]);
    expect(await minutes('?targetId=main-wall')).toEqual([5]);
    expect(await minutes('?from=2026-12-01T08:02:00Z&to=2026-12-01T08:04:00Z')).toEqual([4, 3, 2]);
    expect(await minutes('?from=2026-12-01&to=2026-12-01')).toEqual([5, 4, 3, 2, 1]);
    expect(await minutes('?to=2026-11-30')).toEqual([]);
    expect(await minutes('?from=2026-12-02')).toEqual([]);
    expect(await minutes('?cragId=roshka&action=sector.update')).toEqual([5, 3, 1]);
  });

  it('filters by route sub-action and by route, under any action and within an owner\'s crags', async () => {
    await seed([
      entry(1, { subChanges: [{ action: 'route.update', id: 'r1', label: 'Classic' }] }),
      entry(2, {
        subChanges: [
          { action: 'route.delete', id: 'r1', label: 'Classic' },
          { action: 'route.create', id: 'r2', label: 'Roof' },
        ],
      }),
      entry(3, { action: 'sector.delete', subChanges: [{ action: 'route.delete', id: 'r2', label: 'Roof' }] }),
      entry(4, { cragId: 'other', subChanges: [{ action: 'route.delete', id: 'r1' }] }),
      entry(5),
    ]);
    await addMember('roshka', OWNER.uid, 'owner');

    expect(await minutesFor(SUPERADMIN, '?subAction=route.delete')).toEqual([4, 3, 2]);
    expect(await minutesFor(SUPERADMIN, '?routeId=r1')).toEqual([4, 2, 1]);
    // Both must match the same sub-change: entry 2 deletes r1 and creates r2.
    expect(await minutesFor(SUPERADMIN, '?subAction=route.delete&routeId=r2')).toEqual([3]);
    expect(await minutesFor(SUPERADMIN, '?subAction=route.create&routeId=r1')).toEqual([]);
    expect(await minutesFor(SUPERADMIN, '?action=sector.update&subAction=route.delete')).toEqual([4, 2]);
    expect(await minutesFor(OWNER, '?subAction=route.delete')).toEqual([3, 2]);
  });

  it('pages with a cursor, including entries that share a timestamp', async () => {
    await seed([entry(1), entry(2), entry(2), entry(3), entry(4)]);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(res.status).toBe(200);
      seen.push(...(res.body.entries as Array<{ id: string }>).map((item) => item.id));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it.each([
    ['an unknown parameter', '?crag=roshka'],
    ['an unknown action', '?action=crag.burn'],
    ['an unknown sub-action', '?subAction=route.burn'],
    ['a route id over 128 characters', `?routeId=${'r'.repeat(129)}`],
    ['a malformed cursor', '?cursor=abc'],
    ['a limit over 100', '?limit=101'],
    ['a bad date', '?from=yesterday'],
  ])('rejects %s', async (_name, query) => {
    const res = await list(query);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('still lists entries when the Auth profiles cannot be read', async () => {
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));
    await seed([entry(1)]);
    const failing: AuthDirectory = {
      ...directory,
      async getByUids() {
        throw new Error('Auth is down');
      },
    };

    const res = await list('', failing);
    expect(res.status).toBe(200);
    expect(res.body.entries[0].actorAccount).toBeNull();
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'WARNING',
      message: 'Failed to read Auth profiles for audit entries',
    }));
  });
});
