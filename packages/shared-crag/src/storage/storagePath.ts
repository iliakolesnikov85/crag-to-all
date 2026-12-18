const CRAGS_PREFIX = 'crags';
const GALLERY_FOLDER = 'images';
const TOPO_FOLDER = 'topo-images';
const THUMBS_FOLDER = 'thumbs';

/** Storage object path `crags/<cragId>/<parts...>`. */
export function cragStoragePath(cragId: string, ...parts: string[]): string {
  return [CRAGS_PREFIX, cragId, ...parts].join('/');
}

/** Storage object path of a crag's OpenTopo tile ZIP: `crags/<cragId>/tiles/opentopo/pack.zip`. */
export function opentopoPackPath(cragId: string): string {
  return cragStoragePath(cragId, 'tiles', 'opentopo', 'pack.zip');
}

/** Storage object path of a crag's PDF guide: `crags/<cragId>/<cragId>-guide.pdf`. */
export function cragGuidePdfPath(cragId: string): string {
  return cragStoragePath(cragId, `${cragId}-guide.pdf`);
}

/** Storage object path of a full-size gallery photo: `crags/<cragId>/images/<imageFile>`. */
export function cragGalleryImagePath(cragId: string, imageFile: string): string {
  return cragStoragePath(cragId, GALLERY_FOLDER, imageFile);
}

/** Storage object path of a gallery thumbnail: `crags/<cragId>/images/thumbs/<imageFile>`. */
export function cragGalleryThumbPath(cragId: string, imageFile: string): string {
  return cragStoragePath(cragId, GALLERY_FOLDER, THUMBS_FOLDER, imageFile);
}

/**
 * File name of a topo's thumbnail, always a WebP: `abc.jpg` → `abc.webp`.
 * It is also the name a topo gets when it is converted to WebP.
 */
export function topoWebpFile(imageFile: string): string {
  return `${imageFile.replace(/\.[^./]*$/, '')}.webp`;
}

/** Storage object path of a topo: `crags/<cragId>/topo-images/<imageFile>`. */
export function cragTopoImagePath(cragId: string, imageFile: string): string {
  return cragStoragePath(cragId, TOPO_FOLDER, imageFile);
}

/**
 * Storage object path of a topo's thumbnail:
 * `crags/<cragId>/topo-images/thumbs/<topoWebpFile(imageFile)>`.
 */
export function cragTopoThumbPath(cragId: string, imageFile: string): string {
  return cragStoragePath(cragId, TOPO_FOLDER, THUMBS_FOLDER, topoWebpFile(imageFile));
}
