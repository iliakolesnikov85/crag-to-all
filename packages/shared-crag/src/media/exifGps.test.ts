import { describe, expect, it } from 'vitest';
import { readExifGps, readImageGps, type ExifGps } from './exifGps';

const BYTE = 1;
const ASCII = 2;
const LONG = 4;
const RATIONAL = 5;
const SRATIONAL = 10;
const GPS_IFD_TAG = 0x8825;
const TBILISI = gpsFields({ latRef: 'N', lat: dms(41, 43, 3000), lonRef: 'E', lon: dms(44, 47, 1500) });

/** One IFD entry. A rational is two values: numerator, then denominator. */
interface Field {
  tag: number;
  type: typeof BYTE | typeof ASCII | typeof LONG | typeof RATIONAL | typeof SRATIONAL;
  values: number[];
}

interface GpsTags {
  latRef?: string;
  lat?: number[];
  lonRef?: string;
  lon?: number[];
  type?: Field['type'];
}

function text(value: string): number[] {
  return [...value].map((char) => char.charCodeAt(0));
}

function elementBytes(type: Field['type']): number {
  return type === BYTE || type === ASCII ? 1 : 4;
}

function writeElement(view: DataView, at: number, field: Field, value: number, littleEndian: boolean) {
  if (elementBytes(field.type) === 1) view.setUint8(at, value);
  else if (field.type === SRATIONAL) view.setInt32(at, value, littleEndian);
  else view.setUint32(at, value, littleEndian);
}

/**
 * A TIFF block: the header, IFD0 (with a GPS pointer when `gps` is given),
 * the GPS IFD, then the values too long to sit in their entries.
 */
function tiff(littleEndian: boolean, gps: Field[] | null, ifd0: Field[] = []): Uint8Array {
  const ifdBytes = (count: number) => 2 + count * 12 + 4;
  const gpsAt = 8 + ifdBytes(ifd0.length + (gps ? 1 : 0));
  const ifds: Field[][] = [
    gps ? [...ifd0, { tag: GPS_IFD_TAG, type: LONG, values: [gpsAt] }] : ifd0,
    ...(gps ? [gps] : []),
  ];
  const all = ifds.flat();
  const outOfLine = all.filter((field) => field.values.length * elementBytes(field.type) > 4);
  let dataAt = gpsAt + (gps ? ifdBytes(gps.length) : 0);
  const size = dataAt + outOfLine.reduce((sum, field) => sum + field.values.length * elementBytes(field.type), 0);
  const view = new DataView(new ArrayBuffer(size));
  view.setUint16(0, littleEndian ? 0x4949 : 0x4d4d);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);

  let ifdAt = 8;
  for (const fields of ifds) {
    view.setUint16(ifdAt, fields.length, littleEndian);
    fields.forEach((field, i) => {
      const entry = ifdAt + 2 + i * 12;
      const rational = field.type === RATIONAL || field.type === SRATIONAL;
      view.setUint16(entry, field.tag, littleEndian);
      view.setUint16(entry + 2, field.type, littleEndian);
      view.setUint32(entry + 4, rational ? field.values.length / 2 : field.values.length, littleEndian);
      let valueAt = entry + 8;
      if (outOfLine.includes(field)) {
        view.setUint32(entry + 8, dataAt, littleEndian);
        valueAt = dataAt;
        dataAt += field.values.length * elementBytes(field.type);
      }
      field.values.forEach((value, j) => {
        writeElement(view, valueAt + j * elementBytes(field.type), field, value, littleEndian);
      });
    });
    ifdAt += ifdBytes(fields.length);
  }
  return new Uint8Array(view.buffer);
}

/** Degrees, minutes and hundredths of seconds as three rationals. */
function dms(degrees: number, minutes: number, centiseconds: number): number[] {
  return [degrees, 1, minutes, 1, centiseconds, 100];
}

function gpsFields({ latRef, lat, lonRef, lon, type = RATIONAL }: GpsTags): Field[] {
  return [
    ...(latRef === undefined ? [] : [{ tag: 1, type: ASCII, values: text(`${latRef}\0`) } as Field]),
    ...(lat === undefined ? [] : [{ tag: 2, type, values: lat }]),
    ...(lonRef === undefined ? [] : [{ tag: 3, type: ASCII, values: text(`${lonRef}\0`) } as Field]),
    ...(lon === undefined ? [] : [{ tag: 4, type, values: lon }]),
  ];
}

function withExifHeader(block: Uint8Array): Uint8Array {
  return new Uint8Array([...text('Exif\0\0'), ...block]);
}

function expectPosition(result: ExifGps, lat: number, lon: number) {
  expect(result.kind).toBe('position');
  if (result.kind !== 'position') return;
  expect(result.position.lat).toBeCloseTo(lat, 9);
  expect(result.position.lon).toBeCloseTo(lon, 9);
}

function jpegWithExif(block: Uint8Array): Uint8Array {
  const data = [...text('Exif\0\0'), ...block];
  const length = data.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, ...data, 0xff, 0xd9]);
}

describe('readExifGps', () => {
  it('reads degrees, minutes and seconds from a little-endian block', () => {
    expectPosition(readExifGps(tiff(true, TBILISI)), 41.725, 44.7875);
  });

  it('reads a big-endian block after an Exif header, with S and W as negative', () => {
    const block = tiff(false, gpsFields({ latRef: 'S', lat: dms(33, 51, 5400), lonRef: 'W', lon: dms(70, 40, 0) }));
    expectPosition(readExifGps(withExifHeader(block)), -33.865, -(70 + 40 / 60));
  });

  it('reads signed rationals holding decimal degrees', () => {
    const fields = gpsFields({ latRef: 'N', lat: [417250, 10000], lonRef: 'E', lon: [447875, 10000], type: SRATIONAL });
    expectPosition(readExifGps(tiff(true, fields)), 41.725, 44.7875);
  });

  it('counts a missing reference as north or east', () => {
    expectPosition(readExifGps(tiff(false, gpsFields({ lat: dms(41, 43, 3000), lon: dms(44, 47, 1500) }))), 41.725, 44.7875);
  });

  it('has no GPS when IFD0 has no GPS pointer', () => {
    const camera = [{ tag: 0x010f, type: ASCII, values: text('Canon\0') } as Field];
    expect(readExifGps(tiff(true, null, camera))).toEqual({ kind: 'none' });
    expect(readExifGps(withExifHeader(tiff(false, null)))).toEqual({ kind: 'none' });
  });

  it('is unusable when the GPS tags hold no valid position', () => {
    const versionOnly = [{ tag: 0, type: BYTE, values: [2, 3, 0, 0] } as Field];
    expect(readExifGps(tiff(true, versionOnly))).toEqual({ kind: 'unusable' });
    expect(readExifGps(tiff(true, gpsFields({ lat: dms(41, 43, 3000) })))).toEqual({ kind: 'unusable' });
    expect(readExifGps(tiff(true, gpsFields({ lat: [41, 1, 43, 0, 0, 0], lon: dms(44, 47, 1500) }))))
      .toEqual({ kind: 'unusable' });
    expect(readExifGps(tiff(true, gpsFields({ lat: dms(91, 0, 0), lon: dms(44, 47, 1500) }))))
      .toEqual({ kind: 'unusable' });
    expect(readExifGps(tiff(true, gpsFields({ lat: dms(41, 0, 0), lon: dms(181, 0, 0) }))))
      .toEqual({ kind: 'unusable' });
    expect(readExifGps(tiff(true, gpsFields({ lat: [41], lon: [44], type: LONG }))))
      .toEqual({ kind: 'unusable' });
  });

  it('is unusable when the block cannot be read', () => {
    const block = tiff(true, TBILISI);
    expect(readExifGps(new Uint8Array([]))).toEqual({ kind: 'unusable' });
    expect(readExifGps(new Uint8Array(text('Exif\0\0')))).toEqual({ kind: 'unusable' });
    expect(readExifGps(new Uint8Array([0x58, 0x58, 42, 0, 8, 0, 0, 0]))).toEqual({ kind: 'unusable' });
    expect(readExifGps(new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0]))).toEqual({ kind: 'unusable' });
    expect(readExifGps(new Uint8Array([0x49, 0x49, 42, 0, 0xff, 0, 0, 0]))).toEqual({ kind: 'unusable' });
    expect(readExifGps(block.subarray(0, 40))).toEqual({ kind: 'unusable' });
    expect(readExifGps(block.subarray(0, block.length - 4))).toEqual({ kind: 'unusable' });
  });
});

describe('readImageGps', () => {
  it('reads the position from the EXIF in an image file', () => {
    expectPosition(readImageGps(jpegWithExif(tiff(true, TBILISI))), 41.725, 44.7875);
  });

  it('has no GPS when the file has no EXIF', () => {
    expect(readImageGps(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toEqual({ kind: 'none' });
    expect(readImageGps(new Uint8Array(text('GIF89a')))).toEqual({ kind: 'none' });
  });
});
