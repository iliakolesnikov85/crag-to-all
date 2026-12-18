import {
  bboxContains,
  bboxSizeKm,
  bboxSpan,
  padBbox,
  tilesForBbox,
  type BBox,
  type OpenTopoTilePackInfo,
  type TileCoord,
} from '@crag-to-all/shared-crag';

const TILE_BBOX_PADDING_RATIO = 0.25;
const TILE_BBOX_MIN_PADDING_DEG = 0.003;
/** Safety cap (~60 km) against oversized tile-pack queries. */
const MAX_BBOX_SPAN_DEG = 0.6;
/** Preferred offline min zoom for usable overview when zoomed out. */
const TILE_ZOOM_MIN_PREFERRED = 10;

/**
 * Mean OpenTopo PNG bytes per tile, calibrated from real packs (~14 KB).
 * Combined with bbox area (km²) via tiles-per-km² at each zoom.
 */
const AVG_BYTES_PER_TILE = 14_000;

/** Earth circumference used for Web Mercator tile edge length (km). */
const EARTH_CIRCUMFERENCE_KM = 40_075.016686;

function tupleToBbox(tuple: [number, number, number, number]): BBox {
  return {
    south: tuple[0],
    west: tuple[1],
    north: tuple[2],
    east: tuple[3],
  };
}

/**
 * Estimate pack size from geographic footprint (km × km).
 * At each zoom, tiles ≈ ceil(width/tileKm) × ceil(height/tileKm), then × mean PNG size.
 */
function estimateTilePackBytes(bbox: BBox, zoomMin: number, zoomMax: number): number {
  const { widthKm, heightKm } = bboxSizeKm(bbox);
  const midLatRad = ((bbox.south + bbox.north) / 2) * (Math.PI / 180);
  const cosLat = Math.max(0.01, Math.cos(midLatRad));

  let total = 0;
  for (let z = zoomMin; z <= zoomMax; z++) {
    const tileKm = (EARTH_CIRCUMFERENCE_KM * cosLat) / 2 ** z;
    const tilesX = Math.max(1, Math.ceil(widthKm / tileKm));
    const tilesY = Math.max(1, Math.ceil(heightKm / tileKm));
    total += tilesX * tilesY * AVG_BYTES_PER_TILE;
  }
  return total;
}

/** Prefer z10–16; raise min zoom only when the area-based estimate exceeds the cap. */
function pickZoomMin(bbox: BBox): number {
  for (let zoomMin = TILE_ZOOM_MIN_PREFERRED; zoomMin <= TILE_ZOOM_MAX; zoomMin++) {
    if (estimateTilePackBytes(bbox, zoomMin, TILE_ZOOM_MAX) <= TILE_PACK_MAX_BYTES) {
      return zoomMin;
    }
  }
  return TILE_ZOOM_MAX;
}

/** Matches MapTab fitBounds maxZoom; online OpenTopo layer may still allow z17. */
export const TILE_ZOOM_MAX = 16;
export const TILE_PACK_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Bump when tile pack policy or path layout changes. 3 = z10–16 and an
 * area-based estimate. 4 = no tile left out after its retries, so packs built
 * before that rule, which could have gaps, are rebuilt.
 */
export const TILE_PACK_VERSION = 4;

export type TilePackStatus =
  | { kind: 'not-downloaded' }
  | { kind: 'up-to-date' }
  | { kind: 'outdated'; reason: 'bbox' | 'version' };

/** The area a pack covers, and the zooms and tiles it holds. */
export interface TilePackPlan {
  /** The crag's bounds with padding around them. */
  bbox: BBox;
  zoomMin: number;
  zoomMax: number;
  tiles: TileCoord[];
  estimatedBytes: number;
  widthKm: number;
  heightKm: number;
}

/**
 * The pack to build for these (unpadded) crag bounds, or the span in degrees
 * of the padded area when it is too large for a pack.
 */
export function planTilePack(requiredBbox: BBox): TilePackPlan | { tooLargeSpanDeg: number } {
  const bbox = padBbox(requiredBbox, TILE_BBOX_PADDING_RATIO, TILE_BBOX_MIN_PADDING_DEG);
  const span = bboxSpan(bbox);
  if (span > MAX_BBOX_SPAN_DEG) return { tooLargeSpanDeg: span };

  const zoomMin = pickZoomMin(bbox);
  const { widthKm, heightKm } = bboxSizeKm(bbox);
  return {
    bbox,
    zoomMin,
    zoomMax: TILE_ZOOM_MAX,
    tiles: tilesForBbox(bbox, zoomMin, TILE_ZOOM_MAX),
    estimatedBytes: estimateTilePackBytes(bbox, zoomMin, TILE_ZOOM_MAX),
    widthKm,
    heightKm,
  };
}

/** Whether a stored OpenTopo tile pack still covers the required (unpadded) crag bounds. */
export function tilePackStatus(
  tilePack: OpenTopoTilePackInfo | undefined,
  requiredBbox: BBox,
): TilePackStatus {
  if (!tilePack) return { kind: 'not-downloaded' };
  if (tilePack.packVersion !== TILE_PACK_VERSION) {
    return { kind: 'outdated', reason: 'version' };
  }
  if (!bboxContains(tupleToBbox(tilePack.bbox), requiredBbox)) {
    return { kind: 'outdated', reason: 'bbox' };
  }
  return { kind: 'up-to-date' };
}

export function bboxToTuple(bbox: BBox): [number, number, number, number] {
  return [bbox.south, bbox.west, bbox.north, bbox.east];
}
