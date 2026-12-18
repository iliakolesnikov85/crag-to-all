import { readExifGps } from '@crag-to-all/shared-crag';
import sharp, { type Metadata } from 'sharp';
import { convertToWebp, FULL_MAX_PX } from './webpImages';

/** Formats a browser shows as they are, so a topo in one may be kept. */
const KEPT_FORMATS = new Set(['jpeg', 'webp']);
/**
 * Longest side of a topo's thumbnail, in pixels: about a phone's width in CSS
 * pixels. The explorer crops it to a 16:9 card in the Overview grid, one
 * column wide on a phone, and to 120 px on the map. A phone has 2–3 screen
 * pixels to a CSS pixel, so the card enlarges it. A preview can bear that, as
 * the sector page shows the full topo, and it costs about half the bytes of a
 * 560 px one. Smaller than a gallery thumbnail, which the gallery shows larger.
 */
const TOPO_THUMB_MAX_PX = 420;

/**
 * Whether the file carries something a browser would apply or a viewer could
 * read: a rotation, or GPS tags. An EXIF block that cannot be read counts as
 * holding GPS tags, so the topo is converted and loses it.
 */
function needsMetadataRemoved(metadata: Metadata): boolean {
  if (metadata.orientation !== undefined && metadata.orientation !== 1) return true;
  if (metadata.exif && readExifGps(metadata.exif).kind !== 'none') return true;
  return metadata.xmp !== undefined && metadata.xmp.toString('utf8').includes('GPS');
}

export interface PreparedTopo {
  /**
   * The file to store as the topo: the WebP copy, or the input unchanged when
   * `converted` is false.
   */
  full: Buffer;
  /** True when `full` is the WebP copy, so the topo is stored as `.webp`. */
  converted: boolean;
  /** Upright WebP, at most 420 px on its longer side. */
  thumb: Buffer;
}

/**
 * Turns a topo into the files to store (convertToWebp). It keeps the input
 * unchanged when converting would not help: a JPEG or WebP no larger than the
 * full copy's 2048 px, upright, with no GPS position in its EXIF or XMP, whose
 * WebP copy is not smaller. A topo exported for the web is usually one: WebP
 * at the full copy's quality makes it larger.
 *
 * Rejects as convertToWebp does.
 */
export async function prepareTopo(input: Buffer): Promise<PreparedTopo> {
  const webp = await convertToWebp(input, TOPO_THUMB_MAX_PX);
  const metadata = await sharp(input).metadata();
  const { format, width, height } = metadata;
  const keep =
    KEPT_FORMATS.has(format ?? '') &&
    width !== undefined &&
    height !== undefined &&
    Math.max(width, height) <= FULL_MAX_PX &&
    !needsMetadataRemoved(metadata) &&
    webp.full.length >= input.length;
  return keep
    ? { full: input, converted: false, thumb: webp.thumb }
    : { full: webp.full, converted: true, thumb: webp.thumb };
}
