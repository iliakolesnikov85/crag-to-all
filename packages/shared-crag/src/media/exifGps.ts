import type { LatLng } from '../model/types';
import { findImageExif } from './imageExif';

/** "Exif\0\0", which some EXIF blocks start with before the TIFF header. */
const EXIF_HEADER = 'Exif\0\0';
const TIFF_LITTLE_ENDIAN = 0x4949;
const TIFF_BIG_ENDIAN = 0x4d4d;
const TIFF_MAGIC = 42;
const IFD_ENTRY_BYTES = 12;
/** The IFD0 tag that points to the GPS tags. */
const GPS_IFD_TAG = 0x8825;
const GPS_LATITUDE_REF = 1;
const GPS_LATITUDE = 2;
const GPS_LONGITUDE_REF = 3;
const GPS_LONGITUDE = 4;
const RATIONAL = 5;
const SRATIONAL = 10;
const RATIONAL_BYTES = 8;
/** An entry's value is stored in the entry when it fits in these bytes, else at an offset. */
const INLINE_VALUE_BYTES = 4;
const NO_GPS: ExifGps = { kind: 'none' };
const UNUSABLE: ExifGps = { kind: 'unusable' };

interface Tiff {
  view: DataView;
  littleEndian: boolean;
}

interface IfdEntry {
  type: number;
  count: number;
  /** Where the entry's value, or the offset to it, is stored. */
  field: number;
}

function u16(tiff: Tiff, at: number): number {
  return tiff.view.getUint16(at, tiff.littleEndian);
}

function u32(tiff: Tiff, at: number): number {
  return tiff.view.getUint32(at, tiff.littleEndian);
}

function i32(tiff: Tiff, at: number): number {
  return tiff.view.getInt32(at, tiff.littleEndian);
}

/** The TIFF data after an optional "Exif\0\0" header, or null when it does not start with a TIFF header. */
function openTiff(exif: Uint8Array): Tiff | null {
  const start = String.fromCharCode(...exif.subarray(0, EXIF_HEADER.length)) === EXIF_HEADER
    ? EXIF_HEADER.length
    : 0;
  const view = new DataView(exif.buffer, exif.byteOffset + start, exif.byteLength - start);
  if (view.byteLength < 8) return null;
  const order = view.getUint16(0);
  if (order !== TIFF_LITTLE_ENDIAN && order !== TIFF_BIG_ENDIAN) return null;
  const tiff = { view, littleEndian: order === TIFF_LITTLE_ENDIAN };
  return u16(tiff, 2) === TIFF_MAGIC ? tiff : null;
}

/** The IFD's entries by tag, keeping the first of a repeated tag. Throws RangeError when it runs past the data. */
function readIfd(tiff: Tiff, at: number): Map<number, IfdEntry> {
  const entries = new Map<number, IfdEntry>();
  const count = u16(tiff, at);
  for (let i = 0; i < count; i++) {
    const entry = at + 2 + i * IFD_ENTRY_BYTES;
    const tag = u16(tiff, entry);
    if (!entries.has(tag)) {
      entries.set(tag, { type: u16(tiff, entry + 2), count: u32(tiff, entry + 4), field: entry + 8 });
    }
  }
  return entries;
}

/** The first character of a GPS reference tag, such as N or W. */
function readRef(tiff: Tiff, ref: IfdEntry | undefined): string | undefined {
  if (!ref || ref.count < 1) return undefined;
  const at = ref.count > INLINE_VALUE_BYTES ? u32(tiff, ref.field) : ref.field;
  return String.fromCharCode(tiff.view.getUint8(at)).toUpperCase();
}

/**
 * Degrees from up to three rationals (degrees, minutes, seconds), negative
 * when the reference is `negativeRef`. A missing reference counts as N or E.
 * Null when the tag is missing, has another type, or divides by zero.
 */
function readCoordinate(
  tiff: Tiff,
  entry: IfdEntry | undefined,
  ref: IfdEntry | undefined,
  negativeRef: string,
): number | null {
  if (!entry || (entry.type !== RATIONAL && entry.type !== SRATIONAL) || entry.count < 1) {
    return null;
  }
  const at = u32(tiff, entry.field);
  const read = entry.type === SRATIONAL ? i32 : u32;
  let degrees = 0;
  for (let i = 0; i < Math.min(entry.count, 3); i++) {
    const numerator = read(tiff, at + i * RATIONAL_BYTES);
    const denominator = read(tiff, at + i * RATIONAL_BYTES + 4);
    if (denominator === 0) return null;
    degrees += numerator / denominator / 60 ** i;
  }
  return readRef(tiff, ref) === negativeRef ? -degrees : degrees;
}

/**
 * What an image's EXIF says about where it was taken:
 * - `none`: no GPS tags.
 * - `position`: a valid latitude and longitude.
 * - `unusable`: GPS tags without a valid position, or an EXIF block that
 *   cannot be read, so GPS tags may be in it.
 */
export type ExifGps =
  | { kind: 'none' }
  | { kind: 'position'; position: LatLng }
  | { kind: 'unusable' };

/** Reads the GPS position from an EXIF block: TIFF data, with or without an "Exif\0\0" header before it. */
export function readExifGps(exif: Uint8Array): ExifGps {
  try {
    const tiff = openTiff(exif);
    if (!tiff) return UNUSABLE;
    const pointer = readIfd(tiff, u32(tiff, 4)).get(GPS_IFD_TAG);
    if (!pointer) return NO_GPS;
    const gps = readIfd(tiff, u32(tiff, pointer.field));
    const lat = readCoordinate(tiff, gps.get(GPS_LATITUDE), gps.get(GPS_LATITUDE_REF), 'S');
    const lon = readCoordinate(tiff, gps.get(GPS_LONGITUDE), gps.get(GPS_LONGITUDE_REF), 'W');
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return UNUSABLE;
    return { kind: 'position', position: { lat, lon } };
  } catch (error) {
    if (error instanceof RangeError) return UNUSABLE;
    throw error;
  }
}

/** Reads the GPS position from a JPEG, PNG or WebP file (findImageExif). A file without EXIF has `none`. */
export function readImageGps(image: Uint8Array): ExifGps {
  const exif = findImageExif(image);
  return exif ? readExifGps(exif) : NO_GPS;
}
