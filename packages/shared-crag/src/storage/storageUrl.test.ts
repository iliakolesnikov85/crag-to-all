import { describe, expect, it } from 'vitest';
import { storageDownloadUrl } from './storageUrl';

describe('storageDownloadUrl', () => {
  it('encodes the whole path, slashes too, on the production host', () => {
    expect(storageDownloadUrl('crag-to-all', 'crags/roshka/a b.webp')).toBe(
      'https://firebasestorage.googleapis.com/v0/b/crag-to-all/o/crags%2Froshka%2Fa%20b.webp?alt=media',
    );
  });

  it('uses the origin it is given, such as the emulator', () => {
    expect(storageDownloadUrl('demo', 'crags/roshka/roshka.json', 'http://localhost:9199')).toBe(
      'http://localhost:9199/v0/b/demo/o/crags%2Froshka%2Froshka.json?alt=media',
    );
  });
});
