import { getFirebaseStorage } from '@crag-to-all/shared-firebase';
import type { BackupStorage, ImageStorage } from '../types';

/**
 * Gzip bytes, stored as they are. No `Content-Encoding: gzip`, so Storage
 * never unzips the file on download.
 */
const BACKUP_CONTENT_TYPE = 'application/gzip';

/** A failed upload rejects. The upload route logs it, with the crag and path. */
export function createFirebaseImageStorage(): ImageStorage {
  return {
    uploadImage: (storagePath, data) => getFirebaseStorage().uploadImage(storagePath, data),
  };
}

/** Call `initializeFirebase` before using it. */
export function createFirebaseBackupStorage(): BackupStorage {
  const files = getFirebaseStorage();
  return {
    upload: (path, data) => files.uploadFile(path, data, BACKUP_CONTENT_TYPE),
    async list(prefix) {
      // listFiles returns names relative to the prefix.
      const folder = prefix.replace(/\/+$/, '');
      const names = await files.listFiles(`${folder}/`);
      return names.map((name) => `${folder}/${name}`);
    },
    download: (path) => files.downloadFile(path),
    remove: (path) => files.deleteFile(path, { ignoreNotFound: true }),
  };
}
