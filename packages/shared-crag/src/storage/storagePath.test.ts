import { describe, expect, it } from 'vitest';
import { cragGuidePdfPath, opentopoPackPath } from './storagePath';

describe('crag storage paths', () => {
  it('names the PDF guide after the crag, at the top of its folder', () => {
    expect(cragGuidePdfPath('roshka')).toBe('crags/roshka/roshka-guide.pdf');
  });

  it('puts the OpenTopo pack under tiles/opentopo/', () => {
    expect(opentopoPackPath('roshka')).toBe('crags/roshka/tiles/opentopo/pack.zip');
  });
});
