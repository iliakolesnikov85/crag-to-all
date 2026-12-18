import { createHash } from 'node:crypto';
import { prepareTopo, type PreparedTopo } from '@crag-to-all/shared-firebase/images';
import type { RequestHandler } from 'express';
import multer from 'multer';
import { badRequest } from '../http/errors';
import { convertUploadedImage } from './uploadedImages';

const IMAGE_FIELD_NAME = 'image';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
});

function detectImageType(buffer: Buffer): { ext: string; contentType: string } | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return { ext: 'gif', contentType: 'image/gif' };
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

export { IMAGE_FIELD_NAME, MAX_IMAGE_BYTES };

export const imageUploadMiddleware: RequestHandler = (req, res, next) => {
  upload.single(IMAGE_FIELD_NAME)(req, res, next);
};

/** An uploaded file whose first bytes match a supported image type. */
export interface UploadedImage {
  buffer: Buffer;
  ext: string;
  contentType: string;
}

export interface ProcessedTopoImage extends PreparedTopo {
  /**
   * `<SHA-256 of the uploaded bytes>.webp`, or the uploaded extension when the
   * upload is kept as it is. The thumbnail is named after it (cragTopoThumbPath).
   */
  imageFile: string;
}

/**
 * Checks the multipart `image` file of an upload route: present, and a JPEG,
 * PNG, WebP, or GIF by its magic bytes. The client's name and type are ignored.
 */
export function readUploadedImage(file: Express.Multer.File | undefined): UploadedImage {
  if (!file?.buffer?.length) {
    throw badRequest('multipart field "image" with an image file is required');
  }
  const detected = detectImageType(file.buffer);
  if (!detected) {
    throw badRequest('image must be a JPEG, PNG, WebP, or GIF file');
  }
  return { buffer: file.buffer, ...detected };
}

/**
 * Turns an uploaded topo into the file to store and its thumbnail
 * (prepareTopo), one upload at a time (convertUploadedImage). It is named by
 * the SHA-256 of the uploaded bytes, so the same file uploaded twice is stored
 * once.
 */
export async function processTopoImage(upload: UploadedImage): Promise<ProcessedTopoImage> {
  const topo = await convertUploadedImage('topo', () => prepareTopo(upload.buffer));
  const hash = createHash('sha256').update(upload.buffer).digest('hex');
  return { ...topo, imageFile: `${hash}.${topo.converted ? 'webp' : upload.ext}` };
}
