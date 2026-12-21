import { describe, expect, it } from 'vitest';
import { ROUTE_TYPES } from './types';
import { ASCENT_TYPES, ascentTypesFor } from './ascents';

describe('ascentTypesFor', () => {
  it('never offers an onsight of a boulder', () => {
    expect(ascentTypesFor('Boulder')).toEqual(['flash', 'redpoint']);
  });

  it('offers every type on any other route, and on a route without a type', () => {
    for (const type of ROUTE_TYPES.filter((item) => item !== 'Boulder')) {
      expect(ascentTypesFor(type)).toEqual([...ASCENT_TYPES]);
    }
    expect(ascentTypesFor(undefined)).toEqual([...ASCENT_TYPES]);
  });
});
