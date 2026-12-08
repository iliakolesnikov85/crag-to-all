import type { CragMapMarker, CragMapTrail, LatLng } from '../model/types';

/**
 * Web Mercator tiles end at this latitude. Beyond it the tile row maths gives
 * a row outside the map, or NaN past the pole.
 */
const MAX_MERCATOR_LAT = 85.0511287798;

function collectCragCoordinates(crag: CragBoundsInput): LatLng[] {
  const coords: LatLng[] = [];
  for (const s of crag.sectors) {
    if (s.geo) coords.push(s.geo);
  }
  for (const m of crag.markers ?? []) {
    coords.push(m.geo);
  }
  for (const t of crag.trails ?? []) {
    coords.push(...t.points);
  }
  return coords;
}

/** Keeps a tile column or row on the map: 0 to 2^z − 1. */
function clampTileIndex(index: number, z: number): number {
  return Math.min(Math.max(index, 0), Math.pow(2, z) - 1);
}

/** A longitude past ±180° (a padded bbox can reach it) gets the edge column. */
function lonToTileX(lon: number, z: number): number {
  return clampTileIndex(Math.floor(((lon + 180) / 360) * Math.pow(2, z)), z);
}

/** A latitude past ±MAX_MERCATOR_LAT gets the edge row. */
function latToTileY(lat: number, z: number): number {
  const clampedLat = Math.min(Math.max(lat, -MAX_MERCATOR_LAT), MAX_MERCATOR_LAT);
  const latRad = (clampedLat * Math.PI) / 180;
  return clampTileIndex(
    Math.floor(
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
        Math.pow(2, z),
    ),
    z,
  );
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

/** The fields `computeCragBounds` reads. A `CragData` or Mongo sector documents both fit. */
export interface CragBoundsInput {
  sectors: ReadonlyArray<{ geo: LatLng | null }>;
  markers?: ReadonlyArray<Pick<CragMapMarker, 'geo'>>;
  trails?: ReadonlyArray<Pick<CragMapTrail, 'points'>>;
}

export function computeCragBounds(crag: CragBoundsInput): BBox | null {
  const coords = collectCragCoordinates(crag);
  if (coords.length === 0) return null;

  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const { lat, lon } of coords) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  }
  return { south, west, north, east };
}

/** All XYZ tiles covering a bbox across the given zoom range (inclusive). */
export function tilesForBbox(
  bbox: BBox,
  zoomMin: number,
  zoomMax: number,
): TileCoord[] {
  const tiles: TileCoord[] = [];
  for (let z = zoomMin; z <= zoomMax; z++) {
    const xMin = lonToTileX(bbox.west, z);
    const xMax = lonToTileX(bbox.east, z);
    const yMin = latToTileY(bbox.north, z);
    const yMax = latToTileY(bbox.south, z);
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        tiles.push({ z, x, y });
      }
    }
  }
  return tiles;
}

/** Pad a bbox by ratio of its span, with a minimum padding in degrees. */
export function padBbox(
  bbox: BBox,
  paddingRatio: number,
  minPaddingDeg: number,
): BBox {
  const latPad = Math.max((bbox.north - bbox.south) * paddingRatio, minPaddingDeg);
  const lonPad = Math.max((bbox.east - bbox.west) * paddingRatio, minPaddingDeg);
  return {
    south: bbox.south - latPad,
    west: bbox.west - lonPad,
    north: bbox.north + latPad,
    east: bbox.east + lonPad,
  };
}

/** The larger of the bbox's latitude and longitude spans, in degrees. */
export function bboxSpan(bbox: BBox): number {
  return Math.max(bbox.north - bbox.south, bbox.east - bbox.west);
}

/** Geographic width/height/area of a bbox in kilometres (WGS84 approx). */
export function bboxSizeKm(bbox: BBox): {
  widthKm: number;
  heightKm: number;
  areaKm2: number;
} {
  const midLatRad = ((bbox.south + bbox.north) / 2) * (Math.PI / 180);
  const heightKm = (bbox.north - bbox.south) * 111.32;
  const widthKm = (bbox.east - bbox.west) * 111.32 * Math.cos(midLatRad);
  return {
    widthKm,
    heightKm,
    areaKm2: Math.max(0, widthKm * heightKm),
  };
}

export function bboxContains(outer: BBox, inner: BBox): boolean {
  return (
    inner.south >= outer.south &&
    inner.north <= outer.north &&
    inner.west >= outer.west &&
    inner.east <= outer.east
  );
}
