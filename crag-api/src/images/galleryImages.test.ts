import { CRAG_IMAGE_FILE_PATTERN } from '@crag-to-all/shared-crag';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { processGalleryImage } from './galleryImages';

// The conversion itself is tested in shared-firebase (webpImages.test.ts), and
// the upload queue and errors in uploadedImages.test.ts.
describe('processGalleryImage', () => {
  it('gives every upload a new name, even the same photo twice', async () => {
    const input = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#888' },
    })
      .jpeg()
      .toBuffer();
    const first = await processGalleryImage(input);
    const second = await processGalleryImage(input);
    expect(first.imageFile).toMatch(CRAG_IMAGE_FILE_PATTERN);
    expect(second.imageFile).toMatch(CRAG_IMAGE_FILE_PATTERN);
    expect(second.imageFile).not.toBe(first.imageFile);
    expect(await sharp(first.full).metadata()).toMatchObject({ format: 'webp' });
    expect(await sharp(first.thumb).metadata()).toMatchObject({ format: 'webp' });
  });
});
