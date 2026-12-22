import type { AscentView } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import { withAscent, withoutAscent } from './ascentList';

function ascent(id: string, date: string, createdAt = `${date}T10:00:00.000Z`): AscentView {
  return {
    id,
    date,
    type: 'flash',
    gradeOpinion: '6A',
    createdAt,
    updatedAt: createdAt,
    route: {
      id: 'r1',
      name: 'Classic',
      grade: '6A',
      sectorId: 's1',
      sectorName: 'Main Wall',
      cragId: 'roshka',
      cragName: 'Roshka',
    },
  };
}

describe('withAscent', () => {
  it('puts a new ascent in date order, newest first', () => {
    const list = [ascent('b', '2026-12-10'), ascent('a', '2026-11-01')];

    expect(withAscent(list, ascent('c', '2026-11-20')).map((item) => item.id)).toEqual(['b', 'c', 'a']);
    expect(withAscent(list, ascent('d', '2026-12-20')).map((item) => item.id)).toEqual(['d', 'b', 'a']);
  });

  it('puts the latest saved first on the same day', () => {
    const list = [ascent('a', '2026-12-10', '2026-12-10T08:00:00.000Z')];

    const next = withAscent(list, ascent('b', '2026-12-10', '2026-12-10T09:00:00.000Z'));

    expect(next.map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('replaces the ascent with the same id and moves it to its new day', () => {
    const list = [ascent('b', '2026-12-10'), ascent('a', '2026-11-01')];

    const next = withAscent(list, { ...ascent('a', '2026-12-15'), comment: 'Again' });

    expect(next.map((item) => item.id)).toEqual(['a', 'b']);
    expect(next[0]!.comment).toBe('Again');
    expect(list).toHaveLength(2);
  });
});

describe('withoutAscent', () => {
  it('drops the ascent with that id', () => {
    const list = [ascent('b', '2026-12-10'), ascent('a', '2026-11-01')];

    expect(withoutAscent(list, 'b').map((item) => item.id)).toEqual(['a']);
    expect(withoutAscent(list, 'zzz')).toEqual(list);
  });
});
