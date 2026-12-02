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

export function getOfflineCacheName(cragId: string): string {
  return `crag-offline-${cragId}`;
}
