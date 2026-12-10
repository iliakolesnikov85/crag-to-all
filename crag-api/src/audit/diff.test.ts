import { describe, expect, it } from 'vitest';
import { capAuditValue, diffForAudit, MAX_AUDIT_VALUE_BYTES } from './diff';

const route = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, grade: '6a', sectorName: 'Main Wall', ...extra,
});

describe('diffForAudit', () => {
  it('ignores version and updatedAt, and finds nothing in equal states', () => {
    const before = { name: 'Main Wall', version: 1, updatedAt: '2026-12-01T00:00:00.000Z' };
    const after = { name: 'Main Wall', version: 2, updatedAt: '2026-12-02T00:00:00.000Z' };
    expect(diffForAudit(before, after)).toEqual([]);
  });

  it('keeps a changed, added, or removed field whole', () => {
    const changes = diffForAudit(
      { name: 'Main Wall', geo: { lat: 1, lon: 2 }, season: 'summer' },
      { name: 'Cave', geo: { lat: 1, lon: 3 }, altitude: 1200 },
    );
    expect(changes).toEqual([
      { op: 'set', field: 'name', before: 'Main Wall', after: 'Cave' },
      { op: 'set', field: 'geo', before: { lat: 1, lon: 2 }, after: { lat: 1, lon: 3 } },
      { op: 'set', field: 'season', before: 'summer' },
      { op: 'set', field: 'altitude', after: 1200 },
    ]);
  });

  it('compares routes one by one, labelled with the route name', () => {
    const before = {
      routes: [route('r1', 'Classic'), route('r2', 'Old line'), route('r3', 'Arete')],
    };
    const after = {
      routes: [route('r1', 'Classic', { grade: '6b' }), route('r3', 'Arete'), route('r4', 'New line')],
    };
    expect(diffForAudit(before, after)).toEqual([
      { op: 'removed', field: 'routes', key: 'r2', label: 'Old line', value: route('r2', 'Old line') },
      { op: 'changed', field: 'routes', key: 'r1', label: 'Classic', fields: { grade: { before: '6a', after: '6b' } } },
      { op: 'added', field: 'routes', key: 'r4', label: 'New line', value: route('r4', 'New line') },
    ]);
  });

  it('notes a new order of the same routes, and ignores the copied sector name', () => {
    const before = { routes: [route('r1', 'Classic'), route('r2', 'Arete')] };
    const after = {
      routes: [
        route('r2', 'Arete', { sectorName: 'Cave' }),
        route('r1', 'Classic', { sectorName: 'Cave' }),
      ],
    };
    expect(diffForAudit(before, after)).toEqual([{ op: 'reordered', field: 'routes' }]);
  });

  it('compares gallery images by file name', () => {
    const photoA = `${'a'.repeat(64)}.webp`;
    const photoB = `${'b'.repeat(64)}.webp`;
    const changes = diffForAudit(
      { images: [{ imageFile: photoA }] },
      { images: [{ imageFile: photoA, type: 'title' }, { imageFile: photoB }] },
    );
    expect(changes).toEqual([
      { op: 'changed', field: 'images', key: photoA, fields: { type: { after: 'title' } } },
      { op: 'added', field: 'images', key: photoB, value: { imageFile: photoB } },
    ]);
  });

  it('compares a first list against a missing one element by element', () => {
    expect(diffForAudit({}, { images: [{ imageFile: 'a.webp' }] })).toEqual([
      { op: 'added', field: 'images', key: 'a.webp', value: { imageFile: 'a.webp' } },
    ]);
  });

  it('keeps arrays without unique ids whole', () => {
    const before = { trails: [{ name: 'A' }], tags: ['x'] };
    const after = { trails: [{ name: 'B' }], tags: ['x', 'y'] };
    expect(diffForAudit(before, after)).toEqual([
      { op: 'set', field: 'trails', before: [{ name: 'A' }], after: [{ name: 'B' }] },
      { op: 'set', field: 'tags', before: ['x'], after: ['x', 'y'] },
    ]);
  });

  it('replaces a value over the size cap with its size', () => {
    const big = 'x'.repeat(MAX_AUDIT_VALUE_BYTES + 10);
    const [change] = diffForAudit({ notes: 'short' }, { notes: big });
    expect(change).toEqual({
      op: 'set',
      field: 'notes',
      before: 'short',
      after: { omitted: true, bytes: MAX_AUDIT_VALUE_BYTES + 12 },
    });
  });
});

describe('capAuditValue', () => {
  it('keeps small values and sizes large ones', () => {
    expect(capAuditValue({ a: 1 }, 100)).toEqual({ a: 1 });
    expect(capAuditValue('abcdef', 4)).toEqual({ omitted: true, bytes: 8 });
  });
});
