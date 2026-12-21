import type { CragSource, Image, LatLng, Route, Sector } from '@crag-to-all/shared-crag';
import type { CragDocument } from '@crag-to-all/shared-firebase';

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
