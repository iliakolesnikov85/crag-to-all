import type { FirebaseStorageService } from '../firebase/storage';

/** The Storage calls the tile pack uses. `getFirebaseStorage()` fits. */
export type OpenTopoPackStorage = Pick<
  FirebaseStorageService,
  'deleteFile' | 'fileSize' | 'listFiles' | 'uploadFile'
>;
