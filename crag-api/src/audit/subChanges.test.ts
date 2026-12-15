import { describe, expect, it } from 'vitest';
import { subChangesFromDiff, subChangesFromState } from './subChanges';

describe('subChangesFromDiff', () => {
  it('names each added, changed, and removed route', () => {
    expect(subChangesFromDiff([
      { op: 'removed', field: 'routes', key: 'r1', label: 'Old', value: {} },
      { op: 'added', field: 'routes', key: 'r2', label: 'New', value: {} },
      { op: 'changed', field: 'routes', key: 'r3', label: 'Edited', fields: { grade: { before: '6a', after: '6b' } } },
    ])).toEqual([
      { action: 'route.delete', id: 'r1', label: 'Old' },
      { action: 'route.create', id: 'r2', label: 'New' },
      { action: 'route.update', id: 'r3', label: 'Edited' },
    ]);
  });

  it('leaves out the label when the route had no name', () => {
    expect(subChangesFromDiff([{ op: 'added', field: 'routes', key: 'r1', value: {} }])).toEqual([
      { action: 'route.create', id: 'r1' },
    ]);
  });

  it('ignores a reorder, a whole-list set, and other fields', () => {
    expect(subChangesFromDiff([
      { op: 'reordered', field: 'routes' },
      { op: 'set', field: 'routes', before: [], after: [{ name: 'No id' }] },
      { op: 'set', field: 'name', before: 'A', after: 'B' },
      { op: 'added', field: 'images', key: 'topo.webp', value: {} },
    ])).toEqual([]);
  });
});

describe('subChangesFromState', () => {
  const sector = { name: 'Main Wall', routes: [{ id: 'r1', name: 'Classic' }, { id: 'r2', name: '' }] };

  it('names the routes a sector create brings and a sector delete takes', () => {
    expect(subChangesFromState('sector.create', sector)).toEqual([
      { action: 'route.create', id: 'r1', label: 'Classic' },
      { action: 'route.create', id: 'r2' },
    ]);
    expect(subChangesFromState('sector.delete', sector).map((change) => change.action)).toEqual([
      'route.delete', 'route.delete',
    ]);
  });

  it('is empty for other actions, no routes, or routes with no id', () => {
    expect(subChangesFromState('crag.delete', sector)).toEqual([]);
    expect(subChangesFromState('sector.delete', { name: 'Empty' })).toEqual([]);
    expect(subChangesFromState('sector.delete', undefined)).toEqual([]);
    expect(subChangesFromState('sector.delete', { routes: [{ name: 'No id' }, 'junk', { id: '' }] })).toEqual([]);
  });
});
