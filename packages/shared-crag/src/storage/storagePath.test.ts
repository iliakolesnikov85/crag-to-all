import { describe, expect, it } from 'vitest';
import {
  cragGuidePdfPath,
  cragTopoImagePath,
  cragTopoThumbPath,
  opentopoPackPath,
  topoWebpFile,
} from './storagePath';

describe('crag storage paths', () => {
  it('names the PDF guide after the crag, at the top of its folder', () => {
    expect(cragGuidePdfPath('roshka')).toBe('crags/roshka/roshka-guide.pdf');
  });

  it('puts the OpenTopo pack under tiles/opentopo/', () => {
    expect(opentopoPackPath('roshka')).toBe('crags/roshka/tiles/opentopo/pack.zip');
  });

  it('puts a topo under topo-images/ and its WebP thumbnail under topo-images/thumbs/', () => {
    expect(cragTopoImagePath('roshka', 'abc.jpg')).toBe('crags/roshka/topo-images/abc.jpg');
    expect(cragTopoThumbPath('roshka', 'abc.jpg')).toBe('crags/roshka/topo-images/thumbs/abc.webp');
    expect(cragTopoThumbPath('roshka', 'abc.webp')).toBe('crags/roshka/topo-images/thumbs/abc.webp');
  });

  it('names the WebP of a topo by replacing only its last extension', () => {
    expect(topoWebpFile('abc.jpg')).toBe('abc.webp');
    expect(topoWebpFile('abc.JPEG')).toBe('abc.webp');
    expect(topoWebpFile('a.b.png')).toBe('a.b.webp');
    expect(topoWebpFile('abc.webp')).toBe('abc.webp');
    expect(topoWebpFile('abc')).toBe('abc.webp');
  });
});
