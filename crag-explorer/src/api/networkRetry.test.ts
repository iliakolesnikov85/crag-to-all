import { describe, expect, it } from 'vitest';
import { networkRetryDelay } from './networkRetry';

describe('networkRetryDelay', () => {
  it('waits 30 s after the first failure and doubles after each next one', () => {
    expect([1, 2, 3, 4].map(networkRetryDelay)).toEqual([30_000, 60_000, 120_000, 240_000]);
  });

  it('never waits longer than 5 minutes', () => {
    expect(networkRetryDelay(5)).toBe(300_000);
    expect(networkRetryDelay(5000)).toBe(300_000);
  });
});
