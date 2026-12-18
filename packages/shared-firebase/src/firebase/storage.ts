import { getStorage } from 'firebase-admin/storage';
import type { Bucket, File } from '@google-cloud/storage';
import { storageBucketFromEnv } from '../config/firebaseEnv';
import { errorMessage } from '../util/errorMessage';
import { getAdminApp } from './adminApp';

/** Image content type by lower-case file extension. Anything else is served as JPEG. */
const IMAGE_CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['png', 'image/png'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
  ['avif', 'image/avif'],
]);
const DEFAULT_IMAGE_CONTENT_TYPE = 'image/jpeg';

interface StorageTarget {
  bucket: Bucket;
  bucketName: string;
}

let target: StorageTarget | null = null;
let firebaseStorageService: FirebaseStorageService | null = null;

function getInitializedBucket(): Bucket {
  if (!target) {
    throw new Error('Firebase not initialized. Call initializeFirebase() first.');
  }
  return target.bucket;
}

function imageContentType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_CONTENT_TYPES.get(ext) ?? DEFAULT_IMAGE_CONTENT_TYPE;
}

/** Parses a stored JSON file. A parse error names the file and quotes the text around the bad byte. */
function parseJsonFile<T>(filePath: string, bytes: Buffer): T {
  // `trim` also drops a UTF-8 BOM.
  const text = bytes.toString('utf-8').trim();
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    const msg = errorMessage(error);
    const posMatch = /position (\d+)/i.exec(msg);
    const pos = posMatch ? Number(posMatch[1]) : NaN;
    let excerpt = '';
    if (Number.isFinite(pos) && pos >= 0 && pos < text.length) {
      const from = Math.max(0, pos - 60);
      const to = Math.min(text.length, pos + 60);
      excerpt = ` Context around byte ${pos}: ${JSON.stringify(text.slice(from, to))}`;
    }
    console.error(`Failed to parse JSON from ${filePath}:`, error);
    throw new Error(`Invalid JSON in ${filePath}: ${msg}.${excerpt}`);
  }
}

/** GCS object metadata; safe for content-addressed / hashed image filenames. */
export const IMAGE_OBJECT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export class FirebaseStorageService {
  async uploadFile(
    filePath: string,
    data: Buffer | string,
    contentType?: string,
    customMetadata?: Record<string, string>
  ): Promise<void> {
    const uploadData = typeof data === 'string' ? Buffer.from(data, 'utf-8') : data;
    await getInitializedBucket().file(filePath).save(uploadData, {
      resumable: false,
      metadata: contentType || customMetadata
        ? {
          ...(contentType ? { contentType } : {}),
          ...(customMetadata ? { metadata: customMetadata } : {})
        }
        : undefined
    });
  }

  async uploadJson(filePath: string, data: unknown): Promise<void> {
    const jsonString = JSON.stringify(data, null, 2);
    await this.uploadFile(filePath, jsonString, 'application/json');
  }

  async uploadText(filePath: string, text: string, contentType: string = 'text/plain'): Promise<void> {
    await this.uploadFile(filePath, text, contentType);
  }

  async uploadImage(filePath: string, imageBuffer: Buffer): Promise<void> {
    await getInitializedBucket().file(filePath).save(imageBuffer, {
      resumable: false,
      metadata: {
        contentType: imageContentType(filePath),
        cacheControl: IMAGE_OBJECT_CACHE_CONTROL,
        // The app's "Open original" link shows the picture in a new tab. With no
        // disposition set, the Storage emulator serves it as a download.
        contentDisposition: 'inline'
      }
    });
  }

  /** With `ignoreNotFound`, a file that is already gone counts as deleted. */
  async deleteFile(filePath: string, options: { ignoreNotFound?: boolean } = {}): Promise<void> {
    await getInitializedBucket().file(filePath).delete({ ignoreNotFound: options.ignoreNotFound });
  }

  async listFiles(directoryPath: string): Promise<string[]> {
    const [files] = await getInitializedBucket().getFiles({ prefix: directoryPath });
    return files
      .map((file: File) => file.name)
      .filter((name: string) => !name.endsWith('/'))
      .map((name: string) => name.substring(directoryPath.length).replace(/^\/+/, ''))
      .filter((name: string) => name.length > 0);
  }

  async fileExists(filePath: string): Promise<boolean> {
    const [exists] = await getInitializedBucket().file(filePath).exists();
    return exists;
  }

  /** Size in bytes of a stored file, or undefined when there is no such file. */
  async fileSize(filePath: string): Promise<number | undefined> {
    try {
      const [metadata] = await getInitializedBucket().file(filePath).getMetadata();
      return Number(metadata.size);
    } catch (error) {
      if ((error as { code?: unknown }).code === 404) return undefined;
      throw error;
    }
  }

  async downloadFile(filePath: string): Promise<Buffer> {
    const [bytes] = await getInitializedBucket().file(filePath).download();
    return bytes;
  }

  async downloadJson<T>(filePath: string): Promise<T> {
    return parseJsonFile<T>(filePath, await this.downloadFile(filePath));
  }

  async getFileCustomMetadata(filePath: string): Promise<Record<string, string> | null> {
    const file = getInitializedBucket().file(filePath);
    const [exists] = await file.exists();
    if (!exists) {
      return null;
    }

    const [metadata] = await file.getMetadata();
    const custom = metadata.metadata as Record<string, string> | undefined;
    return custom || {};
  }

  getResourceUrl(filePath: string): string {
    if (!target) {
      throw new Error('Firebase is not initialized with storage bucket configuration.');
    }
    const encodedPath = encodeURIComponent(filePath);
    return `https://firebasestorage.googleapis.com/v0/b/${target.bucketName}/o/${encodedPath}?alt=media`;
  }
}

export function initializeFirebase(useEmulator: boolean = false) {
  if (target) return;
  const app = getAdminApp(useEmulator);
  const bucketName = storageBucketFromEnv();
  target = { bucket: getStorage(app).bucket(bucketName), bucketName };
  console.log(
    `Firebase Admin initialized (${useEmulator ? 'emulator' : 'production'} mode, bucket ${bucketName})`,
  );
}

export function getFirebaseStorage(): FirebaseStorageService {
  if (!firebaseStorageService) {
    firebaseStorageService = new FirebaseStorageService();
  }
  return firebaseStorageService;
}
