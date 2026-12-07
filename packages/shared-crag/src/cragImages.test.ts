import { describe, expect, it } from 'vitest';
import { CRAG_IMAGE_FILE_PATTERN, findTitleImage } from './cragImages';
import { cragGalleryImagePath, cragGalleryThumbPath } from './storagePath';

const HASH = 'a'.repeat(64);

describe('findTitleImage', () => {
  it('returns undefined when there are no images', () => {
    expect(findTitleImage(undefined)).toBeUndefined();
    expect(findTitleImage([])).toBeUndefined();
  });

  it('returns undefined when no image is marked title', () => {
    expect(findTitleImage([{ imageFile: `${HASH}.webp` }])).toBeUndefined();
  });

  it('returns the image marked title', () => {
    const cover = { imageFile: `${'b'.repeat(64)}.webp`, type: 'title' as const };
    expect(findTitleImage([{ imageFile: `${HASH}.webp` }, cover])).toBe(cover);
  });
});

describe('CRAG_IMAGE_FILE_PATTERN', () => {
  it('accepts 64 lowercase hex digits with .webp', () => {
    expect(CRAG_IMAGE_FILE_PATTERN.test(`${HASH}.webp`)).toBe(true);
  });

  it.each([
    `${HASH}.jpg`,
    `${HASH.toUpperCase()}.webp`,
    `${HASH.slice(1)}.webp`,
    `../${HASH}.webp`,
    `thumbs/${HASH}.webp`,
    '',
  ])('rejects %j', (name) => {
    expect(CRAG_IMAGE_FILE_PATTERN.test(name)).toBe(false);
  });
});

describe('gallery storage paths', () => {
  it('puts full photos under images/ and thumbnails under images/thumbs/', () => {
    expect(cragGalleryImagePath('roshka', 'x.webp')).toBe('crags/roshka/images/x.webp');
    expect(cragGalleryThumbPath('roshka', 'x.webp')).toBe('crags/roshka/images/thumbs/x.webp');
  });
});
