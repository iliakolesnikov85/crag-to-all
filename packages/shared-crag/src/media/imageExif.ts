/** "Exif\0\0": how a JPEG APP1 segment holding EXIF starts. */
const JPEG_EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
const JPEG_APP1 = 0xe1;
const JPEG_SOS = 0xda;
const JPEG_EOI = 0xd9;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Chunk length, type and CRC around a PNG chunk's data. */
const PNG_CHUNK_OVERHEAD = 12;
const RIFF_HEADER_BYTES = 12;
const RIFF_CHUNK_HEADER_BYTES = 8;
const CONTAINERS: readonly ExifContainer[] = [
  { matches: (image) => startsWith(image, [0xff, 0xd8]), find: findJpegExif },
  { matches: (image) => startsWith(image, PNG_SIGNATURE), find: findPngExif },
  {
    matches: (image) => ascii(image, 0, 4) === 'RIFF' && ascii(image, 8, 4) === 'WEBP',
    find: findWebpExif,
  },
];

/** Finds the EXIF block in one image format. */
interface ExifContainer {
  matches(image: Uint8Array): boolean;
  find(image: Uint8Array): Uint8Array | null;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  return prefix.every((byte, i) => bytes[at + i] === byte);
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Markers with no length after them: TEM, RST0-7 and SOI. */
function isStandaloneJpegMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
}

/** The EXIF APP1 segment's data after "Exif\0\0". EXIF comes before the scan, so the walk stops there. */
function findJpegExif(image: Uint8Array): Uint8Array | null {
  const view = viewOf(image);
  let at = 2;
  while (at + 4 <= image.length) {
    if (image[at] !== 0xff) return null;
    const marker = image[at + 1];
    if (marker === 0xff) {
      at += 1;
    } else if (marker === JPEG_SOS || marker === JPEG_EOI) {
      return null;
    } else if (isStandaloneJpegMarker(marker)) {
      at += 2;
    } else {
      const length = view.getUint16(at + 2);
      if (length < 2) return null;
      const data = at + 4;
      if (marker === JPEG_APP1 && startsWith(image, JPEG_EXIF_HEADER, data)) {
        return image.subarray(data + JPEG_EXIF_HEADER.length, at + 2 + length);
      }
      at += 2 + length;
    }
  }
  return null;
}

/** The eXIf chunk's data. Some writers put it after the image data, so the walk goes on to IEND. */
function findPngExif(image: Uint8Array): Uint8Array | null {
  const view = viewOf(image);
  let at = PNG_SIGNATURE.length;
  while (at + 8 <= image.length) {
    const length = view.getUint32(at);
    const type = ascii(image, at + 4, 4);
    if (type === 'eXIf') return image.subarray(at + 8, at + 8 + length);
    if (type === 'IEND') return null;
    at += PNG_CHUNK_OVERHEAD + length;
  }
  return null;
}

/** The EXIF chunk's data, usually the last chunk. Chunks are padded to an even size. */
function findWebpExif(image: Uint8Array): Uint8Array | null {
  const view = viewOf(image);
  let at = RIFF_HEADER_BYTES;
  while (at + RIFF_CHUNK_HEADER_BYTES <= image.length) {
    const type = ascii(image, at, 4);
    const size = view.getUint32(at + 4, true);
    const data = at + RIFF_CHUNK_HEADER_BYTES;
    if (type === 'EXIF') return image.subarray(data, data + size);
    at = data + size + (size % 2);
  }
  return null;
}

/**
 * The EXIF block of a JPEG, PNG or WebP file: TIFF data, sometimes after an
 * "Exif\0\0" header (readExifGps takes either). Null when the file has none,
 * is another format, or is cut short before it.
 */
export function findImageExif(image: Uint8Array): Uint8Array | null {
  const container = CONTAINERS.find((candidate) => candidate.matches(image));
  return container ? container.find(image) : null;
}
