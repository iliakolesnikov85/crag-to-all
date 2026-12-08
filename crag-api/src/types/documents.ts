import type { SectorDocument as SharedSectorDocument } from '@crag-to-all/shared-crag';

export type { CragDocument, CragMemberDocument, CragMemberRole } from '@crag-to-all/shared-crag';

export interface SectorDocument extends SharedSectorDocument {
  /** Lowercase name for the per-crag unique index. Omitted on extracted sectors. */
  nameKey?: string;
}
