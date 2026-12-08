import type {
  CragImage,
  CragMapMarker,
  CragMapTrail,
  CragMemberRole,
  CragSource,
  DescriptionSection,
  OpenTopoTilePackInfo,
} from '@crag-to-all/shared-crag';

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

export interface ImageUploadResponse {
  imageFile: string;
  storagePath: string;
}

/** `imageFile` names both the full photo and its thumbnail. See `CragImage`. */
export interface GalleryImageUploadResponse {
  imageFile: string;
}
