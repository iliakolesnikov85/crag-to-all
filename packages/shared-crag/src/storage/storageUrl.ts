/** The host that serves public Firebase Storage downloads. */
export const FIREBASE_STORAGE_ORIGIN = 'https://firebasestorage.googleapis.com';

/** The bucket the app and the SEO pages read when none is set. */
export const DEFAULT_STORAGE_BUCKET = 'crag-to-all';

/** Absolute URL of a Storage object path, such as `crags/roshka/images/<file>.webp`. */
export type StorageUrl = (path: string) => string;

/**
 * Public download URL of a Storage object, such as
 * `https://firebasestorage.googleapis.com/v0/b/crag-to-all/o/crags%2Froshka%2Froshka.json?alt=media`.
 * `origin` defaults to production. The local emulator passes its own.
 */
export function storageDownloadUrl(
  bucket: string,
  path: string,
  origin: string = FIREBASE_STORAGE_ORIGIN,
): string {
  return `${origin}/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media`;
}
