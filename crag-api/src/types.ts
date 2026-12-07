import type {
  CragDocument,
  CragImage,
  CragMapMarker,
  CragMapTrail,
  CragMemberRole,
  CragSource,
  DescriptionSection,
  LatLng,
  OpenTopoTilePackInfo,
  Image,
  Route,
  Sector,
  SectorDocument as SharedSectorDocument,
} from '@crag-to-all/shared-crag';

export type { CragDocument, CragMemberDocument, CragMemberRole } from '@crag-to-all/shared-crag';

export interface SectorDocument extends SharedSectorDocument {
  /** Lowercase name for the per-crag unique index. Omitted on extracted sectors. */
  nameKey?: string;
}

export interface CragCreateInput {
  name: string;
  cragId: string;
  source: CragSource;
  /** ISO 3166-1 alpha-2 code. */
  country: string;
  externalId?: string;
}

export type CragContentPatchInput = Pick<CragDocument, 'version'> &
  Partial<Pick<CragDocument, 'description' | 'trails' | 'markers' | 'images'>>;

export type CragSettingsPatchInput = Pick<CragDocument, 'version'> &
  Partial<Pick<CragDocument, 'name' | 'published' | 'country'>>;

export type CragPatchInput = Pick<CragDocument, 'version'> &
  Partial<Pick<
    CragDocument,
    'name' | 'description' | 'trails' | 'markers' | 'images' | 'published' | 'country'
  >>;

export type SectorWriteInput = Omit<Sector, 'id' | 'order' | 'version' | 'updatedAt'>;

/** Partial sector update. `null` clears an optional text field. */
export interface SectorPatch {
  geo?: LatLng;
  name?: string;
  season?: string | null;
  approachTime?: string | null;
  altitude?: string | null;
  orientation?: string | null;
  timeInSun?: string | null;
  /** Full replacement of the sector's routes. */
  routes?: Route[];
  /**
   * Full replacement of the sector's topo images, in display order.
   * Route image refs to a file that no longer appears here are removed.
   */
  images?: Image[];
}

export interface ImageUploadResponse {
  imageFile: string;
  storagePath: string;
}

/** `imageFile` names both the full photo and its thumbnail. See `CragImage`. */
export interface GalleryImageUploadResponse {
  imageFile: string;
}

/** One `crag_members` row as returned by the membership write routes. */
export interface CragMemberResponse {
  userId: string;
  role: CragMemberRole;
}

/** Member row plus the Auth profile shown in the membership table. */
export interface CragMemberView extends CragMemberResponse {
  email: string | null;
  name: string | null;
}

/** Firebase Auth profile used to label members and to resolve an email. */
export interface AuthAccountProfile {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

/**
 * Account reads against Firebase Auth.
 * Tests pass a stub. The server passes the Admin SDK implementation.
 */
export interface AuthDirectory {
  /** Exact email lookup. Null when no account uses that address. */
  findByEmail(email: string): Promise<AuthAccountProfile | null>;
  /** Profiles for these uids. Uids with no Auth user are omitted. */
  getByUids(uids: readonly string[]): Promise<AuthAccountProfile[]>;
}

export interface ImageStorage {
  uploadImage(storagePath: string, data: Buffer): Promise<void>;
}

/** Private Mongo backup files. Every path is a full Storage object path. */
export interface BackupStorage {
  upload(path: string, data: Buffer): Promise<void>;
  /** Full paths of the files under this folder prefix. */
  list(prefix: string): Promise<string[]>;
  download(path: string): Promise<Buffer>;
  /** Resolves once the file is gone, also when it was already gone. */
  remove(path: string): Promise<void>;
}

/** Identity read from a verified Firebase ID token. */
export interface AuthCaller {
  uid: string;
  /** Trimmed address from the token, or null when the token has none. */
  email: string | null;
  emailVerified: boolean;
  /** True only when the custom claim `superadmin` is the boolean `true`. */
  superadmin: boolean;
}

/** Resolves to the caller when `idToken` is a valid Firebase ID token. Rejects otherwise. */
export interface IdTokenVerifier {
  verifyIdToken(idToken: string): Promise<AuthCaller>;
}

export interface CragResponse {
  id: string;
  cragName: string;
  source: CragSource;
  protocolVersion: number;
  description: DescriptionSection[];
  trails: CragMapTrail[];
  markers: CragMapMarker[];
  /** Gallery photos in display order. Empty when the crag has none. */
  images: CragImage[];
  /** True when the stored value is missing. */
  published: boolean;
  /** ISO 3166-1 alpha-2 code. Omitted when the stored crag has none. */
  country?: string;
  opentopoTilePack?: OpenTopoTilePackInfo;
  version: number;
  updatedAt: string;
}

declare global {
  namespace Express {
    interface Request {
      /** Set after a verified ID token. Absent on anonymous requests. */
      caller?: AuthCaller;
      /**
       * Set by the crag access middleware after the caller is allowed to change
       * this crag: its content, or on gallery routes only what the app manages.
       */
      writableCrag?: CragDocument;
    }
  }
}
