export const CRAG_MAP_MARKER_TYPES = [
  'parking_space',
  'water_tap',
  'camping',
  'wc',
  'unknown',
] as const;

export const CRAG_SOURCES = ['external', 'explorer'] as const;

/** `title`: the crag's cover photo. See `CragImage`. */
export const CRAG_IMAGE_TYPES = ['title'] as const;

export const ROUTE_TYPES = [
  'Boulder',
  'Sport',
  'Ice or Mixed',
  'DWS',
] as const;

/**
 * Version of the crag JSON shape that crag-api sends and the explorer reads.
 *
 * Bump it only when the shape changes incompatibly, and ship a Mongo migration
 * with the bump so every stored crag matches the new shape. Offline packs saved
 * on devices keep the old shape. The explorer keeps them and asks for a
 * re-sync. To keep an old pack readable instead, upgrade it where the explorer
 * reads the cached pack (`loadCragDataJson`).
 */
export const CRAG_DATA_PROTOCOL = 3;

export type CragMapMarkerType = (typeof CRAG_MAP_MARKER_TYPES)[number];

export type CragSource = (typeof CRAG_SOURCES)[number];

export type CragImageType = (typeof CRAG_IMAGE_TYPES)[number];

export type RouteType = (typeof ROUTE_TYPES)[number];

/**
 * Grade span for one route type. Routes with no type join the range when the
 * crag has exactly one route type. When the crag has no typed routes, their
 * range has no `type`. Otherwise they are left out.
 */
export interface GradeRange {
  type?: RouteType;
  min: string;
  max: string;
}

/** Totals folded from a crag's sectors for the homepage catalog. */
export interface CragRouteStats {
  routeCount: number;
  /** Counts for route types that appear at least once. */
  typeCounts: Partial<Record<RouteType, number>>;
  /**
   * Easiest and hardest grade per route type, in `ROUTE_TYPES` order, for
   * types with at least one grade that can be ranked. Absent when there is
   * none. See `GradeRange` for routes with no type.
   */
  gradeRanges?: GradeRange[];
  latitude?: number;
  longitude?: number;
  /** Set when every sector that has a season uses the same text. */
  season?: string;
  /** Set when every sector that has an altitude uses the same text. */
  altitude?: string;
}

export interface LatLng {
  lat: number;
  lon: number;
}

export interface Sector {
  /** App-assigned id. Never an upstream sector id. */
  id?: string;
  name: string;
  geo: LatLng | null;
  season?: string;
  approachTime?: string;
  altitude?: string;
  orientation?: string;
  timeInSun?: string;
  routes: Route[];
  images: Image[];
  /** Stored sector position. Present on extract payloads; the API does not return it. */
  order?: number;
  version?: number;
  updatedAt?: string;
}

export interface DescriptionSection {
  subheader: string;
  paragraphs: string[];
}

export interface LinePoint {
  x: number;
  y: number;
}

export interface RouteImage {
  imageFile: string;
  /** Display order of this route on the topo. */
  routeIndex: number;
  /** Polyline in image fractions (0–1). y grows downward. */
  line?: LinePoint[];
}

export interface Route {
  /** App-assigned id. Never an upstream route id. */
  id: string;
  name: string;
  grade: string;
  sectorName: string;
  description: string;
  tags: string[];
  type?: RouteType;
  rating?: number;
  ratingVotes?: string;
  /** Length of the climb, in meters. */
  height?: number;
  images: RouteImage[];
  videos?: Array<{ url: string; addedBy: string }>;
  /**
   * Ascents logged of this route by every climber. Present on
   * `GET /api/crags/:id`, never stored, and left out of `contentHash`, so a
   * new ascent does not mark saved offline packs outdated. A saved pack keeps
   * the count from its download.
   */
  ascentCount?: number;
}

/**
 * A topo, stored at `crags/<cragId>/topo-images/<imageFile>`: a WebP, or a
 * JPEG kept as uploaded when WebP would not be smaller. Its WebP thumbnail is
 * `crags/<cragId>/topo-images/thumbs/<name>.webp` (cragTopoThumbPath).
 */
export interface Image {
  imageFile: string;
}

/**
 * A photo in the crag's gallery. crag-api stores a full-size copy under
 * `crags/<cragId>/images/` and a thumbnail under `crags/<cragId>/images/thumbs/`,
 * both named `imageFile`.
 */
export interface CragImage {
  /** `<64 random hex digits>.webp`, new for every upload. */
  imageFile: string;
  /**
   * `title` marks the crag's cover: the homepage card shows it and the offline
   * pack saves its thumbnail. At most one image of a crag has it.
   */
  type?: CragImageType;
}

export interface CragMapTrail {
  name: string;
  color: string;
  points: LatLng[];
}

export interface CragMapMarker {
  type: CragMapMarkerType;
  info: string;
  geo: LatLng;
}

/**
 * Metadata for a crag's OpenTopo raster tile pack.
 * packVersion 2+: single ZIP at `crags/{cragId}/tiles/opentopo/pack.zip`
 * (entries `z/x/y.png`); clients unpack into Cache Storage.
 */
export interface OpenTopoTilePackInfo {
  /** Padded [south, west, north, east]. */
  bbox: [number, number, number, number];
  zoomMin: number;
  zoomMax: number;
  /** Bump when pack layout/policy changes (2 = ZIP; 3 = z10–16 preferred). */
  packVersion: number;
  fetchedAt: number;
  tileCount: number;
  /** Sum of uncompressed tile PNG byte lengths. */
  totalBytes: number;
  /** Size of the ZIP object in Firebase Storage (packVersion >= 2). */
  archiveBytes: number;
}

export interface CragData {
  protocolVersion: number;
  /** Stable document id. Also the catalog / URL slug. */
  id?: string;
  source?: CragSource;
  name: string;
  sectors: Sector[];
  description: DescriptionSection[];
  trails?: CragMapTrail[];
  markers?: CragMapMarker[];
  opentopoTilePack?: OpenTopoTilePackInfo;
  /**
   * Gallery photos in display order. Absent when the crag has none, and on
   * offline packs saved before galleries existed.
   */
  images?: CragImage[];
  version?: number;
  updatedAt?: string;
  /**
   * Hash of the content an offline pack shows. Present on `GET /api/crags/:id`,
   * never stored. It ignores `version` and `updatedAt`.
   */
  contentHash?: string;
}

export interface Crag {
  /** Stable document id. Also the catalog / URL slug. */
  id: string;
  cragName: string;
  source?: CragSource;
  /** Sectors stored for this crag. Present on catalog responses. */
  sectorCount?: number;
  /**
   * False when the crag is hidden from people who do not manage it.
   * The catalog always sends a boolean. A missing stored value is true.
   */
  published: boolean;
  /**
   * ISO 3166-1 alpha-2 country code.
   * Present on catalog responses when the crag has one. Older crags omit it.
   */
  country?: string;
  /** Present on catalog responses. */
  updatedAt?: string;
  /** Present on catalog responses. Used to rename without loading the crag. */
  version?: number;
  /**
   * Upstream crag id. Present on the catalog when the caller is a superadmin
   * and the crag has one. Other responses omit it.
   */
  externalId?: string;
  /**
   * Plain-text excerpt of the crag description. Present on catalog responses
   * when the crag has one. The homepage shows it on the crag card.
   */
  description?: string;
  /**
   * Route and place totals. Present on catalog responses.
   * Older cached catalogs omit it.
   */
  routeStats?: CragRouteStats;
  /**
   * `imageFile` of the crag's cover photo (see `CragImage`). Present on
   * catalog responses when the crag has one.
   */
  titleImage?: string;
}
