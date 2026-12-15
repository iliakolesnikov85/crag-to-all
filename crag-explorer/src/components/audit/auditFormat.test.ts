import { AUDIT_ACTIONS, AUDIT_SUB_ACTIONS, type AuditEntryView } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import {
  ACTION_LABELS,
  ACTION_OPTIONS,
  SUB_ACTION_LABELS,
  actionOptionValue,
  actorLabel,
  filtersWithActionOption,
  formatAuditValue,
  groupSubChanges,
  routeChangeLabel,
  summarizeChanges,
  targetLabel,
} from './auditFormat';

const userActor: AuditEntryView['actor'] = {
  type: 'user',
  uid: 'u1',
  email: 'recorded@example.com',
  superadmin: false,
};

describe('ACTION_LABELS', () => {
  it('names every action', () => {
    for (const action of AUDIT_ACTIONS) {
      expect(ACTION_LABELS[action]).toMatch(/\w/);
    }
  });
});

describe('SUB_ACTION_LABELS', () => {
  it('names every sub-action', () => {
    for (const subAction of AUDIT_SUB_ACTIONS) {
      expect(SUB_ACTION_LABELS[subAction]).toMatch(/\w/);
    }
  });
});

describe('ACTION_OPTIONS', () => {
  it('lists every action once, with the route sub-actions right under the sector edit', () => {
    const top = ACTION_OPTIONS.filter((option) => option.depth === 0).map((option) => option.value);
    expect(top).toEqual(AUDIT_ACTIONS.map((action) => `action:${action}`));
    const edit = ACTION_OPTIONS.findIndex((option) => option.value === 'action:sector.update');
    expect(ACTION_OPTIONS.slice(edit + 1, edit + 4)).toEqual([
      { value: 'sub:route.create', label: 'Route added', depth: 1 },
      { value: 'sub:route.update', label: 'Route edited', depth: 1 },
      { value: 'sub:route.delete', label: 'Route deleted', depth: 1 },
    ]);
  });
});

describe('action select value', () => {
  it('shows the selected action or sub-action', () => {
    expect(actionOptionValue({})).toBe('');
    expect(actionOptionValue({ action: 'crag.update' })).toBe('action:crag.update');
    expect(actionOptionValue({ subAction: 'route.delete' })).toBe('sub:route.delete');
  });

  it('sets one and clears the other, and keeps every other filter', () => {
    expect(filtersWithActionOption({ cragId: 'roshka', action: 'crag.update' }, 'sub:route.create'))
      .toEqual({ cragId: 'roshka', subAction: 'route.create' });
    expect(filtersWithActionOption({ routeId: 'r1', subAction: 'route.create' }, 'action:sector.delete'))
      .toEqual({ routeId: 'r1', action: 'sector.delete' });
    expect(filtersWithActionOption({ action: 'crag.update' }, '')).toEqual({});
    expect(filtersWithActionOption({ action: 'crag.update' }, 'action:crag.burn')).toEqual({});
  });
});

describe('groupSubChanges', () => {
  it('groups the routes by sub-action, added, then edited, then deleted', () => {
    expect(groupSubChanges({
      subChanges: [
        { action: 'route.delete', id: 'r1', label: 'Old' },
        { action: 'route.create', id: 'r2', label: 'New' },
        { action: 'route.delete', id: 'r3' },
      ],
    })).toEqual([
      { action: 'route.create', routes: [{ id: 'r2', label: 'New' }] },
      { action: 'route.delete', routes: [{ id: 'r1', label: 'Old' }, { id: 'r3', label: 'r3' }] },
    ]);
    expect(groupSubChanges({})).toEqual([]);
  });
});

describe('routeChangeLabel', () => {
  it('names an added, edited, or removed route, and nothing else', () => {
    expect(routeChangeLabel({ op: 'added', field: 'routes', key: 'r1', value: {} })).toBe('Route added');
    expect(routeChangeLabel({ op: 'changed', field: 'routes', key: 'r1', fields: {} })).toBe('Route edited');
    expect(routeChangeLabel({ op: 'removed', field: 'routes', key: 'r1', value: {} })).toBe('Route deleted');
    expect(routeChangeLabel({ op: 'reordered', field: 'routes' })).toBeNull();
    expect(routeChangeLabel({ op: 'added', field: 'images', key: 'a.webp', value: {} })).toBeNull();
  });
});

describe('actorLabel', () => {
  it('prefers the current name, then the current email, then the recorded email, then the uid', () => {
    expect(actorLabel({ actor: userActor, actorAccount: { name: 'Olga', email: 'now@example.com' } }))
      .toBe('Olga');
    expect(actorLabel({ actor: userActor, actorAccount: { name: null, email: 'now@example.com' } }))
      .toBe('now@example.com');
    expect(actorLabel({ actor: userActor, actorAccount: null })).toBe('recorded@example.com');
    expect(actorLabel({ actor: { ...userActor, email: null }, actorAccount: null })).toBe('u1');
  });

  it('names a system actor', () => {
    expect(actorLabel({ actor: { type: 'system', name: 'restore' }, actorAccount: null })).toBe('restore');
  });
});

describe('targetLabel', () => {
  it('uses the label when there is one, else the id', () => {
    expect(targetLabel({ target: { type: 'sector', id: 's1', label: 'Main wall' } })).toBe('Main wall');
    expect(targetLabel({ target: { type: 'member', id: 'uid-2' } })).toBe('uid-2');
  });
});

describe('summarizeChanges', () => {
  it('shows the values of a single short change', () => {
    expect(summarizeChanges({ changes: [{ op: 'set', field: 'role', before: 'admin', after: 'owner' }] }))
      .toBe('role: admin → owner');
    expect(summarizeChanges({ changes: [{ op: 'set', field: 'season', after: 'Spring' }] }))
      .toBe('season: (none) → Spring');
  });

  it('lists the changed fields, up to three', () => {
    expect(summarizeChanges({
      changes: [
        { op: 'set', field: 'name', before: 'A', after: 'B' },
        { op: 'added', field: 'routes', key: 'r1', value: {} },
        { op: 'removed', field: 'routes', key: 'r2', value: {} },
      ],
    })).toBe('name, routes');
    expect(summarizeChanges({
      changes: ['a', 'b', 'c', 'd', 'e'].map((field) => ({ op: 'reordered' as const, field })),
    })).toBe('a, b, c +2 more');
  });

  it('does not inline a long or structured value', () => {
    expect(summarizeChanges({ changes: [{ op: 'set', field: 'geo', before: null, after: { lat: 1, lon: 2 } }] }))
      .toBe('geo');
  });

  it('leaves the routes to the Action cell and names the fields of an edited route', () => {
    const subChanges = [{ action: 'route.update' as const, id: 'r1' }];
    expect(summarizeChanges({
      changes: [{ op: 'changed', field: 'routes', key: 'r1', fields: { grade: { before: '6a', after: '6b' } } }],
      subChanges,
    })).toBe('grade: 6a → 6b');
    expect(summarizeChanges({
      changes: [
        { op: 'changed', field: 'routes', key: 'r1', fields: { grade: { before: '6a', after: '6b' }, name: { before: 'A', after: 'B' } } },
        { op: 'added', field: 'routes', key: 'r2', value: {} },
        { op: 'reordered', field: 'routes' },
      ],
      subChanges,
    })).toBe('grade, name, routes');
    expect(summarizeChanges({ changes: [{ op: 'added', field: 'routes', key: 'r2', value: {} }], subChanges }))
      .toBe('');
    expect(summarizeChanges({ snapshot: { name: 'Main wall' }, subChanges })).toBe('Full record');
  });

  it('names a snapshot and a shortened entry', () => {
    expect(summarizeChanges({ snapshot: { name: 'Roshka' } })).toBe('Full record');
    expect(summarizeChanges({ snapshot: {}, truncated: true })).toBe('Full record (shortened)');
    expect(summarizeChanges({})).toBe('');
  });
});

describe('formatAuditValue', () => {
  it('shows text as it is and other values as JSON', () => {
    expect(formatAuditValue('Main wall')).toBe('Main wall');
    expect(formatAuditValue('')).toBe('(empty)');
    expect(formatAuditValue(undefined)).toBe('(none)');
    expect(formatAuditValue(null)).toBe('null');
    expect(formatAuditValue({ lat: 1 })).toBe('{\n  "lat": 1\n}');
  });

  it('describes a value that was too large to keep', () => {
    expect(formatAuditValue({ omitted: true, bytes: 20_480 })).toBe('(20 KB, not kept)');
    expect(formatAuditValue({ omitted: true, bytes: 10 })).toBe('(1 KB, not kept)');
  });
});
