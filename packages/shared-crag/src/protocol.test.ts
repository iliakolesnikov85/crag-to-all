import { describe, expect, it } from 'vitest';
import { cragDataProtocolStatus } from './protocol';
import { CRAG_DATA_PROTOCOL } from './types';

describe('cragDataProtocolStatus', () => {
  it('is current for the current protocol', () => {
    expect(cragDataProtocolStatus({ protocolVersion: CRAG_DATA_PROTOCOL })).toBe('current');
  });

  it('is older for a lower protocol', () => {
    expect(cragDataProtocolStatus({ protocolVersion: CRAG_DATA_PROTOCOL - 1 })).toBe('older');
  });

  it('is newer for a higher protocol', () => {
    expect(cragDataProtocolStatus({ protocolVersion: CRAG_DATA_PROTOCOL + 1 })).toBe('newer');
  });

  it.each([
    ['a missing protocol', {}],
    ['a string protocol', { protocolVersion: String(CRAG_DATA_PROTOCOL) }],
    ['null', null],
    ['a non-object', 'crag'],
  ])('is older for %s', (_label, data) => {
    expect(cragDataProtocolStatus(data)).toBe('older');
  });
});
