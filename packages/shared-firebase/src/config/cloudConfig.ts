import type { MongoSettings } from '../mongo/connectMongo';
import { needsMongoCredentials, uriHasUser } from '../mongo/mongoUri';
import { envBool, envString } from './env';
import {
  DEFAULT_FIREBASE_AUTH_EMULATOR_HOST,
  DEFAULT_FIREBASE_PROJECT_ID,
  DEFAULT_FIREBASE_STORAGE_EMULATOR_HOST,
  projectIdFromEnv,
  storageBucketFromEnv,
} from './firebaseEnv';

const LOCAL_MONGO_URI = 'mongodb://127.0.0.1:27017';
const DEFAULT_MONGO_DB = 'crag-to-all';

function readMongo(local: boolean): MongoSettings {
  if (local) {
    return { uri: LOCAL_MONGO_URI, db: DEFAULT_MONGO_DB };
  }

  const uri = envString('MONGODB_URI') ?? LOCAL_MONGO_URI;
  const db = envString('MONGODB_DB') ?? DEFAULT_MONGO_DB;
  if (needsMongoCredentials(uri) && !uriHasUser(uri)) {
    throw new Error('Atlas MONGODB_URI must include the database user and password.');
  }
  return { uri, db };
}

function readFirebase(local: boolean | undefined, fallbackUseEmulator: boolean): FirebaseSettings {
  // An explicit pipeline run chooses the emulator only for `--dev-local`.
  // `FIREBASE_USE_EMULATOR` is the API switch and applies when `local` is omitted.
  const useEmulator = local ?? envBool('FIREBASE_USE_EMULATOR', fallbackUseEmulator);
  return {
    useEmulator,
    projectId: projectIdFromEnv() ?? DEFAULT_FIREBASE_PROJECT_ID,
    storageBucket: storageBucketFromEnv(),
    storageEmulatorHost:
      envString('FIREBASE_STORAGE_EMULATOR_HOST') ?? DEFAULT_FIREBASE_STORAGE_EMULATOR_HOST,
    authEmulatorHost: envString('FIREBASE_AUTH_EMULATOR_HOST') ?? DEFAULT_FIREBASE_AUTH_EMULATOR_HOST,
  };
}

export interface FirebaseSettings {
  useEmulator: boolean;
  projectId: string;
  storageBucket: string;
  storageEmulatorHost: string;
  authEmulatorHost: string;
}

export interface CloudConfig {
  mongo: MongoSettings;
  firebase: FirebaseSettings;
}

export interface ReadCloudConfigOptions {
  /**
   * Pipeline `--dev-local`. `true` uses localhost Mongo and the Firebase emulators.
   * `false` uses `MONGODB_URI` and production Firebase. Omit it to follow `FIREBASE_USE_EMULATOR`.
   */
  local?: boolean;
  /** Used when `local` is omitted and `FIREBASE_USE_EMULATOR` is unset. */
  firebaseUseEmulator?: boolean;
}

export function readCloudConfig(options: ReadCloudConfigOptions = {}): CloudConfig {
  return {
    mongo: readMongo(options.local === true),
    firebase: readFirebase(options.local, options.firebaseUseEmulator ?? false),
  };
}

/** Copies Firebase settings onto `process.env` for `initializeFirebase`. */
export function applyFirebaseEnv(firebase: FirebaseSettings): void {
  process.env.FIREBASE_PROJECT_ID = firebase.projectId;
  process.env.FIREBASE_STORAGE_BUCKET_v2 = firebase.storageBucket;
  if (firebase.useEmulator) {
    process.env.FIREBASE_STORAGE_EMULATOR_HOST = firebase.storageEmulatorHost;
    process.env.FIREBASE_AUTH_EMULATOR_HOST = firebase.authEmulatorHost;
    return;
  }
  delete process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
}
