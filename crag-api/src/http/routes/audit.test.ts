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
      .map((uid) => ({ uid, email: 'owner@new.example.com', emailVerified: true, name: 'Olga Owner' }));
  },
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

  function list(query = '', accounts: AuthDirectory | undefined = directory) {
    return request(server.appFor(SUPERADMIN, accounts))
      .get(`/api/audit${query}`)
      .set({ Authorization: 'Bearer any' });
  }

  it('is for the superadmin only', async () => {
    expect((await request(server.app).get('/api/audit')).status).toBe(401);
    const owner = await request(server.appFor(OWNER)).get('/api/audit').set({ Authorization: 'Bearer any' });
    expect(owner.status).toBe(403);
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
