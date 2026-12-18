import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cragGalleryImagePath, cragTopoImagePath } from '@crag-to-all/shared-crag';
import sharp from 'sharp';
import type { FirebaseStorageService } from '../firebase/storage';
import type { CragGuide } from './guideData';

/** Shipped in the package's `assets` folder, next to `dist` and `src`. */
const DEFAULT_COVER_PATH = path.resolve(__dirname, '../../assets/guide-cover.jpg');
/** About 120 dpi across the 186 mm printable width of an A4 page. */
const TOPO_WIDTH_PX = 900;
const COVER_WIDTH_PX = 1600;
const JPEG_QUALITY = 75;

/**
 * A resized copy of the photo as a data URL. PNG stays PNG; anything else
 * becomes JPEG, which has no transparency, so a transparent part of a WebP
 * topo (a PNG drawing that prepareTopo converted) turns white like the page,
 * not black.
 */
async function toDataUrl(input: Buffer, widthPx: number): Promise<string> {
  const { format } = await sharp(input).metadata();
  const resized = sharp(input).rotate().resize({ width: widthPx, withoutEnlargement: true });
  if (format === 'png') {
    const png = await resized.png({ compressionLevel: 9 }).toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  }
  const jpeg = await resized.flatten({ background: '#ffffff' }).jpeg({ quality: JPEG_QUALITY }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

async function loadCover(storage: GuideImageStorage, guide: CragGuide): Promise<string> {
  const input = guide.coverImageFile
    ? await storage.downloadFile(cragGalleryImagePath(guide.cragId, guide.coverImageFile))
    : await readFile(DEFAULT_COVER_PATH);
  return toDataUrl(input, COVER_WIDTH_PX);
}

export type GuideImageStorage = Pick<FirebaseStorageService, 'downloadFile'>;

/** Photos of a guide as data URLs, so the HTML needs no other files. */
export interface GuideImages {
  cover: string;
  /** Keyed by topo `imageFile`. */
  topos: ReadonlyMap<string, string>;
}

/**
 * Downloads the gallery cover (or reads the default cover) and every topo,
 * one at a time. Any photo that cannot be read rejects the whole guide.
 */
export async function loadGuideImages(storage: GuideImageStorage, guide: CragGuide): Promise<GuideImages> {
  const topos = new Map<string, string>();
  for (const sector of guide.sectors) {
    for (const imageFile of sector.topos) {
      if (topos.has(imageFile)) continue;
      const input = await storage.downloadFile(cragTopoImagePath(guide.cragId, imageFile));
      topos.set(imageFile, await toDataUrl(input, TOPO_WIDTH_PX));
    }
  }
  return { cover: await loadCover(storage, guide), topos };
}
