import { describe, expect, it } from 'vitest';
import { formatDateTime, localDay, localDayBound } from './formatDate';

describe('localDay', () => {
  it('reads the local calendar day', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 11, 21, 0, 1))).toBe('2026-12-21');
  });
});

describe('localDayBound', () => {
  it('starts a local day at midnight and ends it a millisecond before the next', () => {
    expect(localDayBound('2026-12-23', 'start')).toBe(new Date(2026, 11, 23).toISOString());
    expect(localDayBound('2026-12-23', 'end')).toBe(new Date(2026, 11, 23, 23, 59, 59, 999).toISOString());
  });

  it('is null for anything but a day', () => {
    expect(localDayBound('2026-12-23T10:00', 'start')).toBeNull();
    expect(localDayBound('yesterday', 'end')).toBeNull();
  });
});

describe('formatDateTime', () => {
  const evening = new Date(2026, 11, 23, 18, 52, 39);

  it('writes the local day and a 24-hour time', () => {
    expect(formatDateTime(evening.getTime())).toBe('2026-12-23 18:52');
    expect(formatDateTime(evening.toISOString())).toBe('2026-12-23 18:52');
  });

  it('adds the seconds when asked', () => {
    expect(formatDateTime(evening.toISOString(), { seconds: true })).toBe('2026-12-23 18:52:39');
  });

  it('pads every part to two digits', () => {
    expect(formatDateTime(new Date(2026, 0, 5, 9, 4, 7).getTime(), { seconds: true })).toBe('2026-01-05 09:04:07');
  });

  it('returns text that is not a date unchanged', () => {
    expect(formatDateTime('not a date')).toBe('not a date');
  });
});
