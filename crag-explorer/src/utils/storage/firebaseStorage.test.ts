import { describe, expect, it } from 'vitest';
import {
  getCragGuideUrl,
  getCragImageUrl,
  getCragOpenTopoPackUrl,
  getCragOpenTopoTileUrl,
  getCragTopoThumbUrl,
  getFirebaseStorageUrl,
} from './firebaseStorage';

const PROD_HOST = 'https://firebasestorage.googleapis.com/v0/b/crag-to-all/o';

describe('firebaseStorage URLs', () => {
  it('encodes path slashes and query-wraps alt=media', () => {
    expect(getFirebaseStorageUrl('crags/roshka/roshka.json')).toBe(
      `${PROD_HOST}/crags%2Froshka%2Froshka.json?alt=media`,
    );
  });

  it('encodes spaces in image filenames', () => {
    expect(getCragImageUrl('roshka', 'a b.jpg')).toBe(
      `${PROD_HOST}/crags%2Froshka%2Ftopo-images%2Fa%20b.jpg?alt=media`,
    );
  });

  it('puts a topo thumbnail under topo-images/thumbs/ as a WebP of the topo name', () => {
    expect(getCragTopoThumbUrl('roshka', 'abc.jpg')).toBe(
      `${PROD_HOST}/crags%2Froshka%2Ftopo-images%2Fthumbs%2Fabc.webp?alt=media`,
    );
  });

  it('builds PDF, pack, and tile URLs', () => {
    expect(getCragGuideUrl('roshka')).toBe(
      `${PROD_HOST}/crags%2Froshka%2Froshka-guide.pdf?alt=media`,
    );
    expect(getCragOpenTopoPackUrl('roshka')).toBe(
      `${PROD_HOST}/crags%2Froshka%2Ftiles%2Fopentopo%2Fpack.zip?alt=media`,
    );
    expect(getCragOpenTopoTileUrl('roshka', 12, 2345, 67)).toBe(
      `${PROD_HOST}/crags%2Froshka%2Ftiles%2Fopentopo%2F12%2F2345%2F67.png?alt=media`,
    );
  });
});
