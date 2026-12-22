import { ascentTypesFor, type AscentView } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import {
  ascentDraft,
  buildAscentWrite,
  gradeOpinionChoices,
  localDay,
  sameAscentDraft,
  type AscentDraft,
  type AscentWriteRules,
} from './ascentDraft';

const TODAY = '2026-12-21';
const RULES: AscentWriteRules = { allowedTypes: ascentTypesFor(undefined), today: TODAY, takenDays: [] };

const ascent: AscentView = {
  id: '0123456789abcdef01234567',
  date: '2026-11-28',
  type: 'redpoint',
  tries: 4,
  gradeOpinion: '6C',
  rating: 2,
  comment: 'Hard top',
  createdAt: '2026-11-28T18:00:00.000Z',
  updatedAt: '2026-11-28T18:00:00.000Z',
  route: {
    id: 'r1',
    name: 'Ocelot',
    grade: '6B+',
    type: 'Boulder',
    sectorId: 's1',
    sectorName: 'Main Wall',
    cragId: 'shulaveri',
    cragName: 'Shulaveri',
  },
};

function draft(patch: Partial<AscentDraft> = {}): AscentDraft {
  return { ...ascentDraft(null, { grade: '6B+' }, TODAY), ...patch };
}

describe('localDay', () => {
  it('reads the local calendar day', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 11, 21, 0, 1))).toBe('2026-12-21');
  });
});

describe('ascentDraft', () => {
  it('starts a new ascent today, as a redpoint of the route grade', () => {
    expect(ascentDraft(null, { grade: '6B+', type: 'Boulder' }, TODAY)).toEqual({
      date: TODAY,
      type: 'redpoint',
      tries: '',
      gradeOpinion: '6B+',
      rating: 0,
      comment: '',
    });
    expect(ascentDraft(null, { grade: '?' }, TODAY).gradeOpinion).toBe('?');
    expect(ascentDraft(null, { grade: '' }, TODAY).gradeOpinion).toBe('?');
  });

  it('keeps an unknown grade of an ascent as unknown', () => {
    expect(ascentDraft({ ...ascent, gradeOpinion: '?' }, { grade: '6B+' }, TODAY).gradeOpinion).toBe('?');
    expect(ascentDraft({ ...ascent, gradeOpinion: '' }, { grade: '6B+' }, TODAY).gradeOpinion).toBe('?');
  });

  it('starts an edit from the ascent', () => {
    expect(ascentDraft(ascent, { grade: '6B+' }, TODAY)).toEqual({
      date: '2026-11-28',
      type: 'redpoint',
      tries: '4',
      gradeOpinion: '6C',
      rating: 2,
      comment: 'Hard top',
    });
    const bare = { ...ascent, type: 'flash' as const, tries: undefined, rating: undefined, comment: undefined };
    expect(ascentDraft(bare, { grade: '6B+' }, TODAY)).toMatchObject({ tries: '', rating: 0, comment: '' });
  });
});

describe('sameAscentDraft', () => {
  it('compares every field', () => {
    expect(sameAscentDraft(draft(), draft())).toBe(true);
    expect(sameAscentDraft(draft(), draft({ comment: 'x' }))).toBe(false);
    expect(sameAscentDraft(draft(), draft({ rating: 1 }))).toBe(false);
  });
});

describe('gradeOpinionChoices', () => {
  it('offers the grade scale without the unknown grade', () => {
    const grades = gradeOpinionChoices('6B+');
    expect(grades).toContain('6B+');
    expect(grades).not.toContain('?');
  });

  it('keeps a grade that is not on the scale first', () => {
    expect(gradeOpinionChoices('V5')[0]).toBe('V5');
    expect(gradeOpinionChoices('?')[0]).toBe('?');
  });
});

describe('buildAscentWrite', () => {
  it('sends the date, type and grade, and leaves blank fields out', () => {
    expect(buildAscentWrite(draft({ comment: '  ' }), RULES)).toEqual({
      ok: true,
      write: { date: TODAY, type: 'redpoint', gradeOpinion: '6B+' },
    });
  });

  it('sends an unknown grade as is, so the API keeps it', () => {
    expect(buildAscentWrite(draft({ gradeOpinion: '?' }), RULES)).toMatchObject({
      ok: true,
      write: { gradeOpinion: '?' },
    });
  });

  it('sends every field the climber filled in, trimmed', () => {
    const result = buildAscentWrite(
      draft({ tries: ' 3 ', gradeOpinion: '6C', rating: 3, comment: ' Nice ' }),
      RULES,
    );
    expect(result).toEqual({
      ok: true,
      write: { date: TODAY, type: 'redpoint', tries: 3, gradeOpinion: '6C', rating: 3, comment: 'Nice' },
    });
  });

  it('sends tries only with a redpoint', () => {
    expect(buildAscentWrite(draft({ type: 'flash', tries: '5' }), RULES)).toMatchObject({
      ok: true,
      write: { type: 'flash' },
    });
    const flash = buildAscentWrite(draft({ type: 'flash', tries: 'abc' }), RULES);
    expect(flash.ok && 'tries' in flash.write).toBe(false);
  });

  it('rejects tries that are not a whole number from 2', () => {
    for (const tries of ['1', '2.5', '-3', 'many', '10000']) {
      const result = buildAscentWrite(draft({ tries }), RULES);
      expect(result.ok ? null : result.errors.tries).toMatch(/whole number from 2/);
    }
  });

  it('rejects a type the route does not allow, or none', () => {
    const boulder = ascentTypesFor('Boulder');
    expect(buildAscentWrite(draft({ type: 'onsight' }), { ...RULES, allowedTypes: boulder })).toEqual({
      ok: false,
      errors: { type: 'Choose how you climbed it.' },
    });
    expect(buildAscentWrite(draft({ type: '' }), RULES).ok).toBe(false);
  });

  it('rejects a missing, impossible, early, or future day', () => {
    const errorFor = (date: string) => {
      const result = buildAscentWrite(draft({ date }), RULES);
      return result.ok ? null : result.errors.date;
    };
    expect(errorFor('')).toBe('Enter the day of the ascent.');
    expect(errorFor('2026-02-31')).toBe('Enter the day of the ascent.');
    expect(errorFor('1899-12-31')).toBe('The day must be 1900-01-01 or later.');
    expect(errorFor('2026-12-22')).toBe('The day cannot be in the future.');
    expect(errorFor(TODAY)).toBeNull();
  });

  it('rejects a day that already has an ascent of the route', () => {
    const rules = { ...RULES, takenDays: ['2026-11-28', TODAY] };

    expect(buildAscentWrite(draft(), rules)).toEqual({
      ok: false,
      errors: { date: 'You already logged this route on this day.' },
    });
    expect(buildAscentWrite(draft({ date: '2026-11-29' }), rules).ok).toBe(true);
  });
});
