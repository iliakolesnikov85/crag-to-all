import { randomBytes } from 'node:crypto';
import { convertToWebp, type WebpImage } from '@crag-to-all/shared-firebase/images';
import { convertUploadedImage } from './uploadedImages';

export interface ProcessedGalleryImage extends WebpImage {
  /** A new random name, `<64 hex digits>.webp`, for both files. */
  imageFile: string;
}

/**
 * Turns an uploaded photo into the two WebP files the gallery stores
 * (convertToWebp), one upload at a time (convertUploadedImage).
 *
 * Every upload gets a new random name, so the bytes under a name never change
 * and clients may keep them for good. The same photo uploaded twice is stored
 * twice.
 */
export async function processGalleryImage(buffer: Buffer): Promise<ProcessedGalleryImage> {
  const { full, thumb } = await convertUploadedImage('gallery image', () => convertToWebp(buffer));
  return { imageFile: `${randomBytes(32).toString('hex')}.webp`, full, thumb };
}
