import { ImagePixelLimitError, UnreadableImageError } from '@crag-to-all/shared-firebase/images';
import { describe, expect, it } from 'vitest';
import { HttpError } from '../http/errors';
import { setLogSink, type LogRecord } from '../log/logger';
import { convertUploadedImage } from './uploadedImages';

const CONVERTED = { full: Buffer.from('full'), thumb: Buffer.from('thumb') };

async function expectBadRequest(promise: Promise<unknown>, message: string): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error('expected convertUploadedImage to reject');
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpError);
  expect((error as HttpError).status).toBe(400);
  expect((error as HttpError).message).toContain(message);
}

describe('convertUploadedImage', () => {
  it('returns what the conversion made', async () => {
    await expect(convertUploadedImage('topo', async () => CONVERTED)).resolves.toBe(CONVERTED);
  });

  it('answers 400 for an image over the pixel limit', async () => {
    const tooLarge = new ImagePixelLimitError(25, new Error('exceeds pixel limit'));
    await expectBadRequest(
      convertUploadedImage('topo', () => Promise.reject(tooLarge)),
      'image must be at most 25 megapixels',
    );
  });

  it('answers 400 for bytes that only look like an image, and logs why', async () => {
    const unreadable = new UnreadableImageError(new Error('VipsJpeg: premature end of input file'));
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));
    try {
      await expectBadRequest(
        convertUploadedImage('gallery image', () => Promise.reject(unreadable)),
        'Could not read this image',
      );
    } finally {
      setLogSink(null);
    }
    expect(records).toEqual([
      expect.objectContaining({
        severity: 'WARNING',
        message: 'Could not read an uploaded gallery image',
        error: expect.any(Error),
      }),
    ]);
  });

  it('keeps any other failure, such as running out of memory, a server error', async () => {
    const outOfMemory = new Error('vips_malloc: out of memory --- size == 400MB');
    await expect(convertUploadedImage('topo', () => Promise.reject(outOfMemory))).rejects.toBe(outOfMemory);
  });

  it('converts one upload at a time, and keeps going after one fails', async () => {
    let running = 0;
    let mostAtOnce = 0;
    let calls = 0;
    const convert = async () => {
      calls += 1;
      if (calls === 1) throw new Error('vips_malloc: out of memory');
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return CONVERTED;
      } finally {
        running -= 1;
      }
    };

    const results = await Promise.allSettled([
      convertUploadedImage('gallery image', convert),
      convertUploadedImage('topo', convert),
      convertUploadedImage('topo', convert),
    ]);

    expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
    expect(mostAtOnce).toBe(1);
  });
});
