import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { badRequest } from '../http/errors';
import { logWarn } from '../log/logger';

const FULL_MAX_PX = 2048;
const THUMB_MAX_PX = 800;
const FULL_QUALITY = 82;
const THUMB_QUALITY = 75;
/**
 * Larger inputs are refused before decoding; the instance has 512 MiB. The
 * limits hold for one decode at a time, and the instance serves many requests
 * at once (apphosting.yaml), so uploads are processed one after another. A
 * baseline JPEG decodes at a reduced size when shrunk, so a large one costs
 * little memory. A progressive JPEG does not: its decoder keeps the DCT
 * coefficients of the whole image, about 3 bytes a pixel (6 without chroma
 * subsampling), so a 100-megapixel one needs 300–600 MB. It gets the lower
 * limit, like GIF, PNG, and WebP, which decode at full size, about 4 bytes a
 * pixel. A file that large can still be a few KB.
 */
const MAX_BASELINE_JPEG_MEGAPIXELS = 100;
const MAX_OTHER_MEGAPIXELS = 25;
const PIXEL_LIMIT_ERROR = 'exceeds pixel limit';
/** libvips' message when an allocation fails. */
const OUT_OF_MEMORY_ERROR = /out of memory/i;

/** Settles when the upload being processed is done. Uploads wait on it in turn. */
let processingQueue: Promise<unknown> = Promise.resolve();

// Each upload is decoded once, so libvips' operation cache only holds memory.
sharp.cache(false);

/** Runs `task` after every task queued before it has settled, failed ones included. */
function runOneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const result = processingQueue.then(task);
  processingQueue = result.catch(() => undefined);
  return result;
}

/** Reads only the header, so it is cheap for any size of image. */
async function maxMegapixelsFor(input: Buffer): Promise<number> {
  const { format, isProgressive } = await sharp(input).metadata();
  return format === 'jpeg' && !isProgressive ? MAX_BASELINE_JPEG_MEGAPIXELS : MAX_OTHER_MEGAPIXELS;
}

function toWebp(
  input: Buffer,
  maxPx: number,
  quality: number,
  maxMegapixels: number,
): Promise<Buffer> {
  return sharp(input, {
    autoOrient: true,
    failOn: 'error',
    limitInputPixels: maxMegapixels * 1_000_000,
  })
    .resize({ width: maxPx, height: maxPx, fit: 'inside', withoutEnlargement: true })
    .webp({ quality })
    .toBuffer();
}

/**
 * What to throw when the upload cannot be read: a 400 that blames the image,
 * unless the server ran out of memory, which stays an error (a 500). An
 * unreadable image is logged, so a server fault behind it shows in the logs.
 */
function readFailure(error: unknown, maxMegapixels: number): unknown {
  const message = error instanceof Error ? error.message : '';
  if (OUT_OF_MEMORY_ERROR.test(message)) return error;
  if (message.includes(PIXEL_LIMIT_ERROR)) {
    return badRequest(`image must be at most ${maxMegapixels} megapixels`);
  }
  logWarn('Could not read an uploaded gallery image', {}, error);
  return badRequest('Could not read this image');
}

async function convertGalleryImage(buffer: Buffer): Promise<ProcessedGalleryImage> {
  let maxMegapixels = MAX_OTHER_MEGAPIXELS;
  let full: Buffer;
  try {
    maxMegapixels = await maxMegapixelsFor(buffer);
    full = await toWebp(buffer, FULL_MAX_PX, FULL_QUALITY, maxMegapixels);
  } catch (error) {
    throw readFailure(error, maxMegapixels);
  }
  // Shrinking the full copy is cheaper than decoding the upload again. It reads
  // bytes this server made, so a failure here is the server's, not the image's.
  const thumb = await toWebp(full, THUMB_MAX_PX, THUMB_QUALITY, MAX_OTHER_MEGAPIXELS);
  return { imageFile: `${randomBytes(32).toString('hex')}.webp`, full, thumb };
}

export interface ProcessedGalleryImage {
  /** A new random name, `<64 hex digits>.webp`, for both files. */
  imageFile: string;
  /** Upright WebP, at most 2048 px on its longer side. */
  full: Buffer;
  /** Upright WebP, at most 800 px on its longer side. */
  thumb: Buffer;
}

/**
 * Turns an uploaded photo into the two WebP files the gallery stores. Both are
 * turned upright from the EXIF orientation and carry no metadata, so a phone
 * photo's GPS position is not published.
 *
 * Every upload gets a new random name, so the bytes under a name never change
 * and clients may keep them for good. The same photo uploaded twice is stored
 * twice.
 *
 * One upload is processed at a time; others wait their turn.
 */
export function processGalleryImage(buffer: Buffer): Promise<ProcessedGalleryImage> {
  return runOneAtATime(() => convertGalleryImage(buffer));
}
