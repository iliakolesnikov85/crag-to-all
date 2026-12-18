import { describe, expect, it } from 'vitest';
import { findImageExif } from './imageExif';

/** Stands in for TIFF data: the container walk does not look inside it. */
const PAYLOAD = [0x49, 0x49, 0x2a, 0x00, 1, 2, 3];
const JFIF = jpegSegment(0xe0, [...text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const XMP = jpegSegment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GPSLatitude="41"/>'));
const EXIF = jpegSegment(0xe1, [...text('Exif\0\0'), ...PAYLOAD]);
const QUANT_TABLE = jpegSegment(0xdb, [0, 1, 2, 3]);
const SCAN = [...jpegSegment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0xd9];

function text(value: string): number[] {
  return [...value].map((char) => char.charCodeAt(0));
}

function u16be(value: number): number[] {
  return [value >> 8, value & 0xff];
}

function u32be(value: number): number[] {
  return [value >>> 24, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function u32le(value: number): number[] {
  return u32be(value).reverse();
}

function jpegSegment(marker: number, data: number[]): number[] {
  return [0xff, marker, ...u16be(data.length + 2), ...data];
}

function jpeg(...segments: number[][]): Uint8Array {
  return new Uint8Array([0xff, 0xd8, ...segments.flat()]);
}

function pngChunk(type: string, data: number[]): number[] {
  return [...u32be(data.length), ...text(type), ...data, 0, 0, 0, 0];
}

function png(...chunks: number[][]): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunks.flat()]);
}

function riffChunk(type: string, data: number[]): number[] {
  return [...text(type), ...u32le(data.length), ...data, ...(data.length % 2 ? [0] : [])];
}

function webp(...chunks: number[][]): Uint8Array {
  const body = [...text('WEBP'), ...chunks.flat()];
  return new Uint8Array([...text('RIFF'), ...u32le(body.length), ...body]);
}

describe('findImageExif', () => {
  it('finds the EXIF segment of a JPEG after its JFIF and XMP segments', () => {
    const image = jpeg(JFIF, XMP, [0xff], EXIF, QUANT_TABLE, SCAN);
    expect(findImageExif(image)).toEqual(new Uint8Array(PAYLOAD));
  });

  it('finds no EXIF in a JPEG after its scan starts, or in a JPEG without it', () => {
    expect(findImageExif(jpeg(JFIF, QUANT_TABLE, SCAN, EXIF))).toBeNull();
    expect(findImageExif(jpeg(JFIF, XMP, QUANT_TABLE, SCAN))).toBeNull();
  });

  it('finds no EXIF in a JPEG cut short or broken before it', () => {
    expect(findImageExif(jpeg(JFIF, [0xff, 0xe1, 0x00]))).toBeNull();
    expect(findImageExif(jpeg(JFIF, [0x00, 0x00, 0x00, 0x00], EXIF))).toBeNull();
    expect(findImageExif(jpeg([0xff, 0xe0, 0x00, 0x01], EXIF))).toBeNull();
  });

  it('finds the eXIf chunk of a PNG, also after the image data', () => {
    const header = pngChunk('IHDR', new Array(13).fill(0));
    const data = pngChunk('IDAT', [1, 2, 3]);
    expect(findImageExif(png(header, data, pngChunk('eXIf', PAYLOAD), pngChunk('IEND', []))))
      .toEqual(new Uint8Array(PAYLOAD));
    expect(findImageExif(png(header, data, pngChunk('IEND', []), pngChunk('eXIf', PAYLOAD))))
      .toBeNull();
  });

  it('finds the EXIF chunk of a WebP after padded chunks, keeping an Exif header for readExifGps', () => {
    const exif = [...text('Exif\0\0'), ...PAYLOAD];
    const image = webp(riffChunk('VP8X', new Array(10).fill(0)), riffChunk('VP8 ', [1, 2, 3]), riffChunk('EXIF', exif));
    expect(findImageExif(image)).toEqual(new Uint8Array(exif));
    expect(findImageExif(webp(riffChunk('VP8 ', [1, 2, 3])))).toBeNull();
  });

  it('finds no EXIF in another format or in a few bytes', () => {
    expect(findImageExif(new Uint8Array([...text('GIF89a'), 1, 0, 1, 0]))).toBeNull();
    expect(findImageExif(new Uint8Array([]))).toBeNull();
    expect(findImageExif(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(findImageExif(new Uint8Array(text('RIFF')))).toBeNull();
  });
});
