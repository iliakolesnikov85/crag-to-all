import { MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import { describe, expect, it } from 'vitest';
import type { CragImage } from '../../types';
import { appendGalleryImages, toggleTitleImage } from './galleryImages';

const A = { imageFile: 'a.webp' };
const B = { imageFile: 'b.webp' };
const C = { imageFile: 'c.webp' };

describe('toggleTitleImage', () => {
  it('makes one image the title and clears the others', () => {
    const images: CragImage[] = [A, { ...B, type: 'title' }, C];
    expect(toggleTitleImage(images, 2)).toEqual([A, B, { ...C, type: 'title' }]);
  });

  it('clears the title when the image already has it', () => {
    expect(toggleTitleImage([A, { ...B, type: 'title' }], 1)).toEqual([A, B]);
  });

  it('returns null for an index out of range', () => {
    expect(toggleTitleImage([A], -1)).toBeNull();
    expect(toggleTitleImage([A], 1)).toBeNull();
  });
});

describe('appendGalleryImages', () => {
  it('appends new files in order and skips ones already there', () => {
    expect(appendGalleryImages([A], ['b.webp', 'a.webp', 'c.webp', 'b.webp'])).toEqual([A, B, C]);
  });

  it('keeps the existing title image', () => {
    const title: CragImage = { ...A, type: 'title' };
    expect(appendGalleryImages([title], ['b.webp'])).toEqual([title, B]);
  });

  it(`stops at ${MAX_CRAG_IMAGES} images`, () => {
    const full = Array.from({ length: MAX_CRAG_IMAGES - 1 }, (_, index) => ({
      imageFile: `${index}.webp`,
    }));
    const next = appendGalleryImages(full, ['x.webp', 'y.webp']);
    expect(next).toHaveLength(MAX_CRAG_IMAGES);
    expect(next[next.length - 1]).toEqual({ imageFile: 'x.webp' });
  });
});
