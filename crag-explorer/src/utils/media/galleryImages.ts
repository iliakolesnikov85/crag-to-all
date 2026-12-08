import { MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import type { CragImage } from '../../types';

/**
 * Makes the image at `index` the crag's cover and clears the mark on every
 * other image, or clears it when that image is already the cover. Returns
 * null for an index out of range.
 */
export function toggleTitleImage(images: readonly CragImage[], index: number): CragImage[] | null {
  if (index < 0 || index >= images.length) return null;
  const makeTitle = images[index].type !== 'title';
  return images.map((image, imageIndex) =>
    makeTitle && imageIndex === index
      ? { imageFile: image.imageFile, type: 'title' }
      : { imageFile: image.imageFile },
  );
}

/**
 * Appends newly uploaded files after the current images. Skips a file the
 * gallery already has, and stops at `MAX_CRAG_IMAGES`.
 */
export function appendGalleryImages(
  images: readonly CragImage[],
  imageFiles: readonly string[],
): CragImage[] {
  const next = images.slice();
  const seen = new Set(images.map((image) => image.imageFile));
  for (const imageFile of imageFiles) {
    if (next.length >= MAX_CRAG_IMAGES) break;
    if (seen.has(imageFile)) continue;
    seen.add(imageFile);
    next.push({ imageFile });
  }
  return next;
}
