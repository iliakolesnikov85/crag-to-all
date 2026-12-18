import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { prepareTopo } from '../images/topoImages';
import type { CragGuide } from './guideData';
import { loadGuideImages } from './guideImages';

const TOPO_FILE = 'drawing.webp';

function guideWithTopo(): CragGuide {
  return {
    cragId: 'roshka',
    name: 'Roshka',
    sectors: [{ name: 'Main Wall', geo: null, topos: [TOPO_FILE], routes: [] }],
  };
}

/** The first pixel's red, green and blue. */
async function firstPixel(dataUrl: string): Promise<number[]> {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  return [...data.subarray(0, 3)];
}

describe('loadGuideImages', () => {
  it('puts a topo drawn on a transparent background on white', async () => {
    const drawing = await sharp({
      create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const stored = await prepareTopo(drawing);
    expect(await sharp(stored.full).metadata()).toMatchObject({ format: 'webp', hasAlpha: true });

    const images = await loadGuideImages({ downloadFile: async () => stored.full }, guideWithTopo());

    const topo = images.topos.get(TOPO_FILE)!;
    expect(topo.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(await firstPixel(topo)).toEqual([255, 255, 255]);
  });
});
