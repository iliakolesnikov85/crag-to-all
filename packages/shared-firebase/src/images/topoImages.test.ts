import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { prepareTopo } from './topoImages';
import { UnreadableImageError } from './webpImages';

/** Random pixels, which a low-quality JPEG holds in fewer bytes than WebP at the full copy's quality. */
function noise(width: number, height: number): sharp.Sharp {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 1;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = seed >> 23;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } });
}

function flat(width: number, height: number): sharp.Sharp {
  return sharp({ create: { width, height, channels: 3, background: '#888' } });
}

describe('prepareTopo', () => {
  it('keeps a web-sized JPEG with no metadata when WebP would be larger, and still makes a thumbnail', async () => {
    const input = await noise(1200, 900).jpeg({ quality: 50 }).toBuffer();

    const topo = await prepareTopo(input);

    expect(topo.converted).toBe(false);
    expect(topo.full).toBe(input);
    expect(await sharp(topo.thumb).metadata()).toMatchObject({ format: 'webp', width: 420, height: 315 });
  });

  it('converts a JPEG when WebP is smaller', async () => {
    const input = await flat(1200, 900).jpeg({ quality: 95 }).toBuffer();

    const topo = await prepareTopo(input);

    expect(topo.converted).toBe(true);
    expect(await sharp(topo.full).metadata()).toMatchObject({ format: 'webp', width: 1200 });
    expect(topo.full.length).toBeLessThan(input.length);
  });

  it('converts a JPEG over 2048 px, even when WebP would be larger at that size', async () => {
    const input = await noise(2400, 1200).jpeg({ quality: 50 }).toBuffer();

    const topo = await prepareTopo(input);

    expect(topo.converted).toBe(true);
    expect(await sharp(topo.full).metadata()).toMatchObject({ format: 'webp', width: 2048 });
  });

  it('keeps a JPEG whose EXIF holds no GPS position or rotation', async () => {
    const input = await noise(600, 400)
      .jpeg({ quality: 50 })
      .withExif({ IFD0: { Make: 'NIKON', Software: 'RawTherapee' } })
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    expect((await prepareTopo(input)).converted).toBe(false);
  });

  it('converts a JPEG with a GPS position in its EXIF, so the position is not published', async () => {
    const input = await noise(600, 400)
      .jpeg({ quality: 50 })
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 43/1 0/1' } })
      .toBuffer();

    const topo = await prepareTopo(input);

    expect(topo.converted).toBe(true);
    expect((await sharp(topo.full).metadata()).exif).toBeUndefined();
  });

  it('converts a JPEG that is not upright, so it is stored turned', async () => {
    const input = await noise(600, 400).jpeg({ quality: 50 }).withMetadata({ orientation: 6 }).toBuffer();

    const topo = await prepareTopo(input);

    expect(topo.converted).toBe(true);
    expect(await sharp(topo.full).metadata()).toMatchObject({ width: 400, height: 600 });
  });

  it('converts a PNG', async () => {
    const input = await noise(600, 400).png().toBuffer();

    const topo = await prepareTopo(input);

    expect(topo.converted).toBe(true);
    expect(await sharp(topo.full).metadata()).toMatchObject({ format: 'webp' });
  });

  it('rejects bytes that are not an image', async () => {
    await expect(prepareTopo(Buffer.from('not an image at all'))).rejects.toBeInstanceOf(UnreadableImageError);
  });
});
