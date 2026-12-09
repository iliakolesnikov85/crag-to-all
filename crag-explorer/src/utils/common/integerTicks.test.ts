import { describe, expect, it } from 'vitest';
import { integerTicks } from './integerTicks';

describe('integerTicks', () => {
  it.each([
    [0, [0]],
    [1, [0, 1]],
    [3, [0, 1, 2, 3]],
    [5, [0, 1, 2, 3, 4, 5]],
    [7, [0, 2, 4, 6, 8]],
    [12, [0, 5, 10, 15]],
    [47, [0, 10, 20, 30, 40, 50]],
    [100, [0, 20, 40, 60, 80, 100]],
    [101, [0, 50, 100, 150]],
  ])('gives whole-number ticks that reach %i', (maxValue, ticks) => {
    expect(integerTicks(maxValue)).toEqual(ticks);
  });
});
