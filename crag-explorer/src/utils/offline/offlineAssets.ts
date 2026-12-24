import { findTitleImage } from '@crag-to-all/shared-crag';
import { CragData } from '../../types';

/** Collect unique image filenames from crag data. */
export function collectCragImageFiles(data: CragData): string[] {
  const files = new Set<string>();
  for (const sector of data.sectors) {
    for (const image of sector.images) {
      files.add(image.imageFile);
    }
    for (const route of sector.routes) {
      for (const image of route.images) {
        files.add(image.imageFile);
      }
    }
  }
  return Array.from(files);
}

/**
 * Topo thumbnails an offline pack saves: one for each sector topo. The
 * Overview and map cards show them, and the two may pick different topos of a
 * sector. On wide screens the Routes tab shows each route's first topo, one of
 * its sector's, or the saved full-size topo when no thumbnail was saved for it.
 * Route pages show topos only at full size.
 */
export function collectCragTopoThumbFiles(data: Pick<CragData, 'sectors'>): string[] {
  const files = new Set<string>();
  for (const sector of data.sectors) {
    for (const image of sector.images) {
      files.add(image.imageFile);
    }
  }
  return Array.from(files);
}

/**
 * Gallery thumbnails an offline pack saves: only the cover's, which the
 * homepage card and the gallery show. Other gallery photos need a connection.
 */
export function collectCragGalleryThumbFiles(data: Pick<CragData, 'images'>): string[] {
  const cover = findTitleImage(data.images);
  return cover ? [cover.imageFile] : [];
}

export function getOfflineCacheName(cragId: string): string {
  return `crag-offline-${cragId}`;
}
