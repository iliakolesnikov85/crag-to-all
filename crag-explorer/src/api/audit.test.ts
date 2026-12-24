import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, requestUrl } from '../test/helpers';
import { auditFiltersToSearch, auditQueryString, listAuditEntries, readAuditFilters } from './audit';
import { getAccessToken } from './auth';

vi.mock('./auth', () => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => 'token-1'),
}));

const entry = {
  id: '0123456789abcdef01234567',
  ts: '2026-12-01T08:00:00.000Z',
  action: 'sector.update',
  actor: { type: 'user', uid: 'owner', email: 'owner@example.com', superadmin: false },
  cragId: 'roshka',
  target: { type: 'sector', id: 's1', label: 'Main wall' },
  changes: [{ op: 'set', field: 'name', before: 'A', after: 'B' }],
  actorAccount: { email: 'owner@example.com', name: 'Olga' },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(getAccessToken).mockReset();
  vi.mocked(getAccessToken).mockResolvedValue('token-1');
});

describe('readAuditFilters', () => {
  it('keeps the known filters and drops values the API would reject', () => {
    const params = new URLSearchParams({
      cragId: 'roshka',
      uid: ' owner ',
      email: 'a@b.c',
      action: 'crag.burn',
      targetId: 's1',
      from: '2026-12-01',
      to: 'yesterday',
      page: '3',
    });
    expect(readAuditFilters(params)).toEqual({
      cragId: 'roshka',
      uid: 'owner',
      email: 'a@b.c',
      targetId: 's1',
      from: '2026-12-01',
    });
    expect(readAuditFilters(new URLSearchParams('action=member.delete'))).toEqual({ action: 'member.delete' });
  });

  it('keeps a known sub-action and a route id, and lets a sub-action replace the action', () => {
    expect(readAuditFilters(new URLSearchParams('subAction=route.delete&routeId=r1'))).toEqual({
      subAction: 'route.delete',
      routeId: 'r1',
    });
    expect(readAuditFilters(new URLSearchParams('action=sector.update&subAction=route.create'))).toEqual({
      subAction: 'route.create',
    });
    expect(readAuditFilters(new URLSearchParams(`subAction=route.burn&routeId=${'r'.repeat(129)}`))).toEqual({});
  });

  it('drops a value longer than the API accepts for its filter', () => {
    const params = new URLSearchParams({
      cragId: 'c'.repeat(65),
      uid: 'u'.repeat(129),
      email: `${'e'.repeat(317)}@b.c`,
      targetId: 't'.repeat(500),
    });
    expect(readAuditFilters(params)).toEqual({ targetId: 't'.repeat(500) });
    expect(readAuditFilters(new URLSearchParams({ cragId: 'c'.repeat(64) }))).toEqual({ cragId: 'c'.repeat(64) });
  });

  it('round-trips through the URL in a fixed order', () => {
    const search = auditFiltersToSearch({ to: '2026-12-02', cragId: 'roshka', email: '' }).toString();
    expect(search).toBe('cragId=roshka&to=2026-12-02');
    expect(auditFiltersToSearch({ routeId: 'r1', subAction: 'route.update', cragId: 'roshka' }).toString())
      .toBe('cragId=roshka&subAction=route.update&routeId=r1');
    expect(readAuditFilters(new URLSearchParams(search))).toEqual({ cragId: 'roshka', to: '2026-12-02' });
  });
});

describe('auditQueryString', () => {
  it('sends local days as the start and end of that day', () => {
    const params = new URLSearchParams(auditQueryString({ from: '2026-12-01', to: '2026-12-02' }, null, 50));
    expect(params.get('from')).toBe(new Date(2026, 11, 1).toISOString());
    expect(params.get('to')).toBe(new Date(new Date(2026, 11, 3).getTime() - 1).toISOString());
    expect(params.get('limit')).toBe('50');
    expect(params.has('cursor')).toBe(false);
  });

  it('adds the cursor and the other filters as they are', () => {
    const params = new URLSearchParams(auditQueryString(
      { cragId: 'roshka', uid: 'owner', email: 'a@b.c', action: 'crag.update', targetId: 's1' },
      '1764576000000_0123456789abcdef01234567',
      25,
    ));
    expect(Object.fromEntries(params)).toEqual({
      cragId: 'roshka',
      uid: 'owner',
      email: 'a@b.c',
      action: 'crag.update',
      targetId: 's1',
      cursor: '1764576000000_0123456789abcdef01234567',
      limit: '25',
    });
  });
});

describe('listAuditEntries', () => {
  it('reads a page with the signed-in token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ entries: [entry], nextCursor: null }));

    const page = await listAuditEntries({ cragId: 'roshka' }, null, 50);

    expect(page).toEqual({ entries: [entry], nextCursor: null });
    const [input, init] = vi.mocked(fetch).mock.calls[0];
    expect(requestUrl(input)).toBe('/api/audit?cragId=roshka&limit=50');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('reads a user block, which names no crag', async () => {
    const block = {
      ...entry,
      action: 'user.block',
      actor: { type: 'user', uid: 'boss', email: 'boss@example.com', superadmin: true },
      target: { type: 'user', id: 'spammer', label: 'Spam Bot' },
      meta: { deletedComments: 3, deletedAscents: 0, accountDisabled: true },
    };
    delete (block as { cragId?: string }).cragId;
    delete (block as { changes?: unknown }).changes;
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ entries: [block], nextCursor: null }));

    await expect(listAuditEntries({}, null, 50)).resolves.toEqual({ entries: [block], nextCursor: null });
  });

  it('keeps the known route sub-changes of an entry and drops the rest', async () => {
    const known = { action: 'route.delete', id: 'r1', label: 'Classic' };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      entries: [
        { ...entry, subChanges: [known, { action: 'topo.delete', id: 't1' }, { action: 'route.create' }] },
        { ...entry, id: 'fedcba9876543210fedcba98', subChanges: [{ action: 'topo.delete', id: 't1' }] },
      ],
      nextCursor: null,
    }));

    const page = await listAuditEntries({}, null, 50);

    expect(page.entries[0]!.subChanges).toEqual([known]);
    expect(page.entries[1]).not.toHaveProperty('subChanges');
  });

  it('throws the API message for an error status', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'forbidden', message: 'Not your crag' }, 403));

    await expect(listAuditEntries({}, null, 50)).rejects.toMatchObject({ message: 'Not your crag', status: 403 });
  });

  it.each([
    ['no entries array', { nextCursor: null }],
    ['a bad cursor', { entries: [], nextCursor: 5 }],
    ['an unknown action', { entries: [{ ...entry, action: 'crag.burn' }], nextCursor: null }],
    ['an entry with no target id', { entries: [{ ...entry, target: { type: 'sector' } }], nextCursor: null }],
    ['sub-changes that are not a list', { entries: [{ ...entry, subChanges: {} }], nextCursor: null }],
  ])('rejects a response with %s', async (_name, body) => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(body));

    await expect(listAuditEntries({}, null, 50)).rejects.toThrow('Audit log returned an unexpected response');
  });
});
