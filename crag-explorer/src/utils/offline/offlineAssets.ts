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
 * sector. Route topos show only at full size, so they get none.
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
