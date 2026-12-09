import { describe, expect, it } from 'vitest';
import { imageAspectRatio } from './imageAspectRatio';

function imageOfSize(naturalWidth: number, naturalHeight: number): HTMLImageElement {
  const image = document.createElement('img');
  Object.defineProperty(image, 'naturalWidth', { value: naturalWidth });
  Object.defineProperty(image, 'naturalHeight', { value: naturalHeight });
  return image;
}

describe('imageAspectRatio', () => {
  it('divides width by height', () => {
    expect(imageAspectRatio(imageOfSize(1600, 1200))).toBeCloseTo(4 / 3);
  });

  it('returns null for an image with no size', () => {
    expect(imageAspectRatio(imageOfSize(0, 0))).toBeNull();
    expect(imageAspectRatio(imageOfSize(800, 0))).toBeNull();
  });
});
