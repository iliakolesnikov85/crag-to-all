import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { convertToWebp, ImagePixelLimitError, UnreadableImageError } from './webpImages';

/** A landscape JPEG whose EXIF says to rotate it 90° clockwise for display, with a GPS tag. */
function phonePhoto(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 90, b: 60 } },
  })
    .jpeg()
    // sharp writes Orientation only through withMetadata, never from withExif.
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Make: 'TestPhone' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 43/1 0/1' },
    })
    .toBuffer();
}

/**
 * A 34-byte GIF that declares one frame of the given size and holds no pixels,
 * the way a crafted upload claims a huge frame in a tiny file.
 */
function largeGif(width: number, height: number): Buffer {
  const u16 = (n: number) => [n & 0xff, n >> 8];
  return Buffer.from([
    ...Buffer.from('GIF89a', 'ascii'),
    ...u16(width), ...u16(height), 0x80, 0, 0, // a global table of 2 colors
    0, 0, 0, 255, 255, 255,
    0x2c, ...u16(0), ...u16(0), ...u16(width), ...u16(height), 0,
    0x02, 0x01, 0x2c, 0x00, // LZW: a clear code, then end of data
    0x3b,
  ]);
}

describe('convertToWebp', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('turns the photo upright, shrinks it to 2048 and 800 px WebP, and drops EXIF', async () => {
    const input = await phonePhoto(4000, 3000);
    expect(await sharp(input).metadata()).toMatchObject({ orientation: 6, exif: expect.any(Buffer) });

    const { full, thumb } = await convertToWebp(input);
    const fullMeta = await sharp(full).metadata();
    const thumbMeta = await sharp(thumb).metadata();

    // Orientation 6 makes the 4000×3000 landscape a 3000×4000 portrait.
    expect(fullMeta).toMatchObject({ format: 'webp', width: 1536, height: 2048 });
    expect(thumbMeta).toMatchObject({ format: 'webp', width: 600, height: 800 });
    for (const meta of [fullMeta, thumbMeta]) {
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
    }
  });

  it('never enlarges a small photo', async () => {
    const input = await sharp({
      create: { width: 320, height: 240, channels: 3, background: '#888' },
    })
      .png()
      .toBuffer();
    const { full, thumb } = await convertToWebp(input);
    expect(await sharp(full).metadata()).toMatchObject({ width: 320, height: 240 });
    expect(await sharp(thumb).metadata()).toMatchObject({ width: 320, height: 240 });
  });

  it('refuses a GIF over 25 megapixels before decoding it', async () => {
    const error = await convertToWebp(largeGif(6000, 5000)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ImagePixelLimitError);
    expect(error).toMatchObject({ maxMegapixels: 25, message: 'image must be at most 25 megapixels' });
  });

  it('accepts a baseline JPEG over 25 megapixels, which decodes shrunk', async () => {
    const { full } = await convertToWebp(await phonePhoto(6000, 4500));
    expect(await sharp(full).metadata()).toMatchObject({ width: 1536, height: 2048 });
  });

  it('refuses a progressive JPEG over 25 megapixels, which cannot decode shrunk', async () => {
    const input = await sharp({
      create: { width: 6000, height: 4500, channels: 3, background: '#888' },
    })
      .jpeg({ progressive: true })
      .toBuffer();
    await expect(convertToWebp(input)).rejects.toBeInstanceOf(ImagePixelLimitError);
  });

  it('blames the image for bytes that only look like one, and keeps the reason', async () => {
    const truncated = (await phonePhoto(300, 200)).subarray(0, 64);
    const error = await convertToWebp(truncated).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnreadableImageError);
    expect((error as UnreadableImageError).cause).toBeInstanceOf(Error);
  });

  it('throws running out of memory unchanged, not as the image\'s fault', async () => {
    const input = await phonePhoto(300, 200);
    const outOfMemory = new Error('vips_malloc: out of memory --- size == 400MB');
    vi.spyOn(sharp.prototype, 'toBuffer').mockRejectedValueOnce(outOfMemory);

    await expect(convertToWebp(input)).rejects.toBe(outOfMemory);
  });

  it('throws a failure to make the thumbnail unchanged', async () => {
    const input = await phonePhoto(300, 200);
    const encodeFailed = new Error('webpsave: unable to encode');
    const realToBuffer = sharp.prototype.toBuffer;
    vi.spyOn(sharp.prototype, 'toBuffer')
      .mockImplementationOnce(function (this: unknown, ...args: unknown[]) {
        return realToBuffer.apply(this, args);
      })
      .mockRejectedValueOnce(encodeFailed);

    await expect(convertToWebp(input)).rejects.toBe(encodeFailed);
  });
});
