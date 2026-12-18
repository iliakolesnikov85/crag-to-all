import { envString } from './env';

export const DEFAULT_FIREBASE_PROJECT_ID = 'crag-to-all';
export const DEFAULT_FIREBASE_STORAGE_BUCKET = 'crag-to-all';
export const DEFAULT_FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9199';
export const DEFAULT_FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

/** `FIREBASE_PROJECT_ID`, or undefined when it is unset. */
export function projectIdFromEnv(): string | undefined {
  return envString('FIREBASE_PROJECT_ID');
}

/** `FIREBASE_STORAGE_BUCKET_v2`, or the default bucket. */
export function storageBucketFromEnv(): string {
  return envString('FIREBASE_STORAGE_BUCKET_v2') ?? DEFAULT_FIREBASE_STORAGE_BUCKET;
}
