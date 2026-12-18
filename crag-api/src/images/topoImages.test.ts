import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { HttpError } from '../http/errors';
import { processTopoImage, readUploadedImage } from './topoImages';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function multerFile(buffer: Buffer, originalname: string): Express.Multer.File {
  return {
    fieldname: 'image',
    originalname,
    encoding: '7bit',
    mimetype: 'application/octet-stream',
    size: buffer.length,
    buffer,
    destination: '',
    filename: '',
    path: '',
    stream: undefined as unknown as Express.Multer.File['stream'],
  };
}

describe('readUploadedImage', () => {
  it('detects the type from the bytes, not the name', () => {
    expect(readUploadedImage(multerFile(PNG_1X1, 'wall.jpg'))).toMatchObject({
      ext: 'png',
      contentType: 'image/png',
    });
  });

  it('rejects a missing file and non-image bytes', () => {
    for (const file of [undefined, multerFile(Buffer.from('not-an-image'), 'notes.txt')]) {
      try {
        readUploadedImage(file);
        throw new Error('expected readUploadedImage to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).status).toBe(400);
      }
    }
  });
});

/** Random pixels as a low-quality JPEG with no metadata, which WebP would only make larger. */
function webSizedJpeg(): Promise<Buffer> {
  const width = 600;
  const height = 400;
  const raw = Buffer.alloc(width * height * 3);
  let seed = 1;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = seed >> 23;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 50 }).toBuffer();
}

describe('processTopoImage', () => {
  it('names the WebP by the SHA-256 of the upload, so the same file gets the same name', async () => {
    const upload = readUploadedImage(multerFile(PNG_1X1, 'wall.png'));
    const hash = createHash('sha256').update(PNG_1X1).digest('hex');
    const first = await processTopoImage(upload);
    const second = await processTopoImage(upload);
    expect(first).toMatchObject({ imageFile: `${hash}.webp`, converted: true });
    expect(second.imageFile).toBe(first.imageFile);
    expect(await sharp(first.full).metadata()).toMatchObject({ format: 'webp' });
    expect(await sharp(first.thumb).metadata()).toMatchObject({ format: 'webp' });
  });

  it('keeps a JPEG that WebP would make larger under its own extension', async () => {
    const jpeg = await webSizedJpeg();
    const hash = createHash('sha256').update(jpeg).digest('hex');
    const topo = await processTopoImage(readUploadedImage(multerFile(jpeg, 'wall.webp')));
    expect(topo).toMatchObject({ imageFile: `${hash}.jpg`, converted: false, full: jpeg });
    expect(await sharp(topo.thumb).metadata()).toMatchObject({ format: 'webp' });
  });
});
