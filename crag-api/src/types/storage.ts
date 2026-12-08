export interface ImageStorage {
  uploadImage(storagePath: string, data: Buffer): Promise<void>;
}

/** Private Mongo backup files. Every path is a full Storage object path. */
export interface BackupStorage {
  upload(path: string, data: Buffer): Promise<void>;
  /** Full paths of the files under this folder prefix. */
  list(prefix: string): Promise<string[]>;
  download(path: string): Promise<Buffer>;
  /** Resolves once the file is gone, also when it was already gone. */
  remove(path: string): Promise<void>;
}
