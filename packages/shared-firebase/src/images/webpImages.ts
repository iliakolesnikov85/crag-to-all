import sharp from 'sharp';

/** Longest side of the thumbnail unless convertToWebp is given another, in pixels. */
const THUMB_MAX_PX = 800;
const FULL_QUALITY = 82;
const THUMB_QUALITY = 75;
/**
 * Larger inputs are refused before decoding; the crag-api instance has 512 MiB.
 * A baseline JPEG decodes at a reduced size when shrunk, so a large one costs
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

// Each image is decoded once, so libvips' operation cache only holds memory.
sharp.cache(false);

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
 * What to throw when the input cannot be read: an error that blames the image,
 * unless the process ran out of memory, which is thrown unchanged.
 */
function readFailure(error: unknown, maxMegapixels: number): unknown {
  const message = error instanceof Error ? error.message : '';
  if (OUT_OF_MEMORY_ERROR.test(message)) return error;
  if (message.includes(PIXEL_LIMIT_ERROR)) return new ImagePixelLimitError(maxMegapixels, error);
  return new UnreadableImageError(error);
}

/** Longest side of the full WebP copy, in pixels. */
export const FULL_MAX_PX = 2048;

export interface WebpImage {
  /** Upright WebP, at most 2048 px on its longer side. */
  full: Buffer;
  /** Upright WebP, at most `thumbMaxPx` (800 by default) on its longer side. */
  thumb: Buffer;
}

/** The image has more pixels than `maxMegapixels` million, so it was not decoded. */
export class ImagePixelLimitError extends Error {
  readonly maxMegapixels: number;
  readonly cause: unknown;

  constructor(maxMegapixels: number, cause: unknown) {
    super(`image must be at most ${maxMegapixels} megapixels`);
    this.name = 'ImagePixelLimitError';
    this.maxMegapixels = maxMegapixels;
    this.cause = cause;
  }
}

/** The bytes are not an image sharp can decode, or are cut short. `cause` says why. */
export class UnreadableImageError extends Error {
  readonly cause: unknown;

  constructor(cause: unknown) {
    super('Could not read this image');
    this.name = 'UnreadableImageError';
    this.cause = cause;
  }
}

/**
 * Turns a photo into the two WebP files that gallery photos and topos are
 * stored as. Both are turned upright from the EXIF orientation and carry no
 * metadata, so a phone photo's GPS position is not published. Neither is
 * enlarged. The thumbnail is at most `thumbMaxPx` on its longer side.
 *
 * Rejects with ImagePixelLimitError or UnreadableImageError when the input is
 * to blame. Any other error, such as running out of memory or failing to make
 * the thumbnail from the full copy this function made, is thrown unchanged.
 */
export async function convertToWebp(input: Buffer, thumbMaxPx = THUMB_MAX_PX): Promise<WebpImage> {
  let maxMegapixels = MAX_OTHER_MEGAPIXELS;
  let full: Buffer;
  try {
    maxMegapixels = await maxMegapixelsFor(input);
    full = await toWebp(input, FULL_MAX_PX, FULL_QUALITY, maxMegapixels);
  } catch (error) {
    throw readFailure(error, maxMegapixels);
  }
  // Shrinking the full copy is cheaper than decoding the input again. It reads
  // bytes made here, so a failure is not the input's fault.
  const thumb = await toWebp(full, thumbMaxPx, THUMB_QUALITY, MAX_OTHER_MEGAPIXELS);
  return { full, thumb };
}
