import {
  cragGalleryImagePath,
  cragGalleryThumbPath,
  cragGuidePdfPath,
  cragStoragePath,
  cragTopoImagePath,
  cragTopoThumbPath,
  DEFAULT_STORAGE_BUCKET,
  FIREBASE_STORAGE_ORIGIN,
  opentopoPackPath,
  storageDownloadUrl,
} from '@crag-to-all/shared-crag';

/**
 * Firebase Storage URL utilities for images, PDFs, and map tiles.
 *
 * Crag documents come from crag-api. File URLs use production Storage unless
 * `npm run dev-local` sets VITE_DEV_LOCAL=true (localhost:9199).
 * `VITE_FIREBASE_STORAGE_BUCKET_v2` selects the bucket; unset uses `crag-to-all`.
 */

const FIREBASE_BUCKET = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET_v2?.trim() || DEFAULT_STORAGE_BUCKET;

const DEV_LOCAL = import.meta.env.VITE_DEV_LOCAL === 'true';

const STORAGE_ORIGIN = DEV_LOCAL ? 'http://localhost:9199' : FIREBASE_STORAGE_ORIGIN;

if (DEV_LOCAL) {
  console.log('Using local Firebase Storage at http://localhost:9199');
} else {
  console.log('Using Firebase Storage production');
}

/**
 * Construct a Firebase Storage URL for a given file path
 * @param filePath - The file path in Firebase Storage (e.g., 'crags/roshka/roshka.json')
 * @returns The public Firebase Storage URL
 */
export function getFirebaseStorageUrl(filePath: string): string {
  return storageDownloadUrl(FIREBASE_BUCKET, filePath, STORAGE_ORIGIN);
}

/**
 * Get the URL for a crag guide PDF
 * @param cragId - The crag identifier
 * @returns The Firebase Storage URL for the guide PDF
 */
export function getCragGuideUrl(cragId: string): string {
  return getFirebaseStorageUrl(cragGuidePdfPath(cragId));
}

/** URL of a full-size topo (`Image.imageFile`). */
export function getCragImageUrl(cragId: string, imageFile: string): string {
  return getFirebaseStorageUrl(cragTopoImagePath(cragId, imageFile));
}

/**
 * URL of a topo's WebP thumbnail (`Image.imageFile`), `thumbs/<name>.webp`.
 * Older topos may have none, so show it with getCragImageUrl as the fallback.
 */
export function getCragTopoThumbUrl(cragId: string, imageFile: string): string {
  return getFirebaseStorageUrl(cragTopoThumbPath(cragId, imageFile));
}

/** URL of a full-size gallery photo (`CragImage.imageFile`). */
export function getCragGalleryImageUrl(cragId: string, imageFile: string): string {
  return getFirebaseStorageUrl(cragGalleryImagePath(cragId, imageFile));
}

/** URL of a gallery photo's thumbnail (`CragImage.imageFile`). */
export function getCragGalleryThumbUrl(cragId: string, imageFile: string): string {
  return getFirebaseStorageUrl(cragGalleryThumbPath(cragId, imageFile));
}

/**
 * Get the URL for the OpenTopo tile ZIP pack in Firebase Storage.
 * Path: `crags/{cragId}/tiles/opentopo/pack.zip`
 */
export function getCragOpenTopoPackUrl(cragId: string): string {
  return getFirebaseStorageUrl(opentopoPackPath(cragId));
}

/**
 * Synthetic Firebase Storage URL used as the Cache Storage key for a tile PNG.
 * Individual PNGs are not uploaded; the offline sync unpacks pack.zip into these keys.
 */
export function getCragOpenTopoTileUrl(
  cragId: string,
  z: number,
  x: number,
  y: number,
): string {
  return getFirebaseStorageUrl(
    cragStoragePath(cragId, 'tiles', 'opentopo', String(z), String(x), `${y}.png`),
  );
}
