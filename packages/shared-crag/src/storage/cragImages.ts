import type { CragImage } from '../model/types';

/** Most photos one crag's gallery may hold. */
export const MAX_CRAG_IMAGES = 100;

/** Name crag-api gives every gallery upload: 64 random lowercase hex digits, then `.webp`. */
export const CRAG_IMAGE_FILE_PATTERN = /^[0-9a-f]{64}\.webp$/;

/** The crag's cover photo, if one of its images is marked `title`. */
export function findTitleImage(images: readonly CragImage[] | undefined): CragImage | undefined {
  return images?.find((image) => image.type === 'title');
}
