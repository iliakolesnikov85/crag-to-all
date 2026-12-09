import { getStorage } from 'firebase-admin/storage';
import type { Bucket, File } from '@google-cloud/storage';
import { getAdminApp } from './admin';

let initialized = false;
let bucket: Bucket | null = null;
let currentBucketName: string | null = null;
let firebaseStorageService: FirebaseStorageService | null = null;

function getInitializedBucket() {
  if (!bucket) {
    throw new Error('Firebase not initialized. Call initializeFirebase() first.');
  }
  return bucket;
}

function guessImageContentType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'avif':
      return 'image/avif';
    default:
      return 'image/jpeg';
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
    const targetBucket = getInitializedBucket();
    await targetBucket.file(filePath).save(uploadData, {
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
    const targetBucket = getInitializedBucket();
    await targetBucket.file(filePath).save(imageBuffer, {
      resumable: false,
      metadata: {
        contentType: guessImageContentType(filePath),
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
    const buffer = await this.downloadFile(filePath);
    let text = buffer.toString('utf-8');
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    text = text.trim();
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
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
    if (!currentBucketName) {
      throw new Error('Firebase is not initialized with storage bucket configuration.');
    }
    const encodedPath = encodeURIComponent(filePath);
    return `https://firebasestorage.googleapis.com/v0/b/${currentBucketName}/o/${encodedPath}?alt=media`;
  }
}

export function initializeFirebase(useEmulator: boolean = false) {
  if (!initialized) {
    const app = getAdminApp(useEmulator);
    const storageBucket = process.env.FIREBASE_STORAGE_BUCKET_v2?.trim() || 'crag-to-all';
    bucket = getStorage(app).bucket(storageBucket);
    currentBucketName = storageBucket;
    initialized = true;
    console.log(
      `Firebase Admin initialized (${useEmulator ? 'emulator' : 'production'} mode, bucket ${storageBucket})`,
    );
  }
}

export function getFirebaseStorage(): FirebaseStorageService {
  if (!firebaseStorageService) {
    firebaseStorageService = new FirebaseStorageService();
  }
  return firebaseStorageService;
}
