import type {
  AscentType,
  CragImage,
  CragMapMarker,
  CragMapTrail,
  CragMemberRole,
  CragRouteStats,
  CragSource,
  DescriptionSection,
  Image,
  LatLng,
  OpenTopoTilePackInfo,
  Route,
  RouteType,
} from '@crag-to-all/shared-crag';

/** Mongo `crags` document. `_id` is the stable crag id (slug). */
export interface CragDocument {
  _id: string;
  name: string;
  source: CragSource;
  protocolVersion: number;
  description: DescriptionSection[];
  trails: CragMapTrail[];
  markers: CragMapMarker[];
  /**
   * Absent on older documents. Absent or true means the crag is public.
   * New writes always set true or false.
   */
  published?: boolean;
  /**
   * ISO 3166-1 alpha-2 code.
   * Absent on older documents. New creates always set it.
   */
  country?: string;
  opentopoTilePack?: OpenTopoTilePackInfo;
  /** Gallery photos in display order. Absent on documents that never had one. */
  images?: CragImage[];
  /** Upstream crag id. A superadmin catalog includes it. Other responses omit it. */
  externalId?: string;
  /**
   * Homepage totals folded from this crag's sectors.
   * Absent until the refresh job (nightly, and on each deploy) or a pipeline
   * import has saved them.
   */
  routeStats?: CragRouteStats;
  version: number;
  updatedAt: Date;
}

/**
 * Route as stored. `externalId` is the upstream route id and is omitted from
 * API responses. `ascentCount` is counted from `ascents` when a crag is read.
 */
export interface StoredRoute extends Omit<Route, 'ascentCount'> {
  externalId?: string;
}

/** Mongo `sectors` document. `_id` is the stable sector id. */
export interface SectorDocument {
  _id: string;
  cragId: string;
  name: string;
  /** Lowercase name for crag-api's per-crag unique index. Omitted on extracted sectors. */
  nameKey?: string;
  geo: LatLng | null;
  season?: string;
  approachTime?: string;
  altitude?: string;
  orientation?: string;
  timeInSun?: string;
  routes: StoredRoute[];
  images: Image[];
  /** Position in the assembled crag. Extracted sectors use name order; explorer sectors append. */
  order: number;
  /** Upstream sector id. Omitted from API responses. */
  externalId?: string;
  version: number;
  updatedAt: Date;
}

/** Mongo `crag_members` document. One row per user on a crag. */
export interface CragMemberDocument {
  cragId: string;
  /** Firebase Auth uid. */
  userId: string;
  role: CragMemberRole;
}

/** The route of an ascent at its last save, shown when the route is gone. */
export interface AscentRouteSnapshot {
  name: string;
  grade: string;
  type?: RouteType;
  sectorName: string;
  cragName: string;
}

/**
 * Mongo `ascents` document. `_id` is an ObjectId. One user's logbook entry.
 * A route can lose its id when the extract matches it again, so the entry
 * also keeps the route's upstream id, when it has one, to find it by.
 */
export interface AscentDocument {
  /** Firebase Auth uid of the climber. */
  uid: string;
  cragId: string;
  routeId: string;
  routeExternalId?: string;
  route: AscentRouteSnapshot;
  /** Calendar day, `YYYY-MM-DD`, with no time zone. */
  date: string;
  type: AscentType;
  tries?: number;
  /** The grade the climber felt. Absent when they gave none. */
  gradeOpinion?: string;
  rating?: number;
  comment?: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Mongo `user_profiles` document. `_id` is the Firebase Auth uid. The public
 * part of an account that other users see next to what it wrote, such as a
 * comment. The email stays in Firebase Auth only.
 */
export interface UserProfileDocument {
  _id: string;
  name: string | null;
  /**
   * When a superadmin blocked the user, who then writes nothing. Absent when
   * the user is not blocked.
   */
  blockedAt?: Date;
  /** The uid of the superadmin who blocked the user. Set with `blockedAt`. */
  blockedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Mongo `route_comments` document. `_id` is an ObjectId. Found by route as an ascent is. */
export interface RouteCommentDocument {
  /** Firebase Auth uid of the author. */
  uid: string;
  cragId: string;
  routeId: string;
  routeExternalId?: string;
  comment: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Mongo `rate_limits` document: how many writes of one kind one user made in
 * one fixed window. `_id` is `<action>:<uid>:<window ms>:<window start ms>`.
 * A TTL index removes it once `expiresAt`, the window's end, has passed.
 */
export interface RateLimitDocument {
  _id: string;
  count: number;
  expiresAt: Date;
}

/**
 * Mongo `deleted_accounts` document: the user deleted their account, so an ID
 * token they still hold writes nothing. `_id` is the Firebase Auth uid. A TTL
 * index removes it once `expiresAt` has passed and no such token is valid.
 */
export interface DeletedAccountDocument {
  _id: string;
  expiresAt: Date;
}
