import { App, cert, getApps, initializeApp } from 'firebase-admin/app';
import {
  DEFAULT_FIREBASE_AUTH_EMULATOR_HOST,
  DEFAULT_FIREBASE_PROJECT_ID,
  DEFAULT_FIREBASE_STORAGE_EMULATOR_HOST,
  projectIdFromEnv,
  storageBucketFromEnv,
} from '../config/firebaseEnv';
import { readServiceAccountFromEnv } from './serviceAccount';

/** Points the Admin SDK at the emulators unless the env already names their hosts. */
function useEmulatorHosts(): void {
  process.env.FIREBASE_STORAGE_EMULATOR_HOST ||= DEFAULT_FIREBASE_STORAGE_EMULATOR_HOST;
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= DEFAULT_FIREBASE_AUTH_EMULATOR_HOST;
}

/** The default Firebase Admin app. Storage and Auth both use this app. */
export function getAdminApp(useEmulator: boolean): App {
  if (useEmulator) useEmulatorHosts();

  const existingApp = getApps()[0];
  if (existingApp) {
    return existingApp;
  }

  const storageBucket = storageBucketFromEnv();
  if (useEmulator) {
    return initializeApp({ projectId: projectIdFromEnv() ?? DEFAULT_FIREBASE_PROJECT_ID, storageBucket });
  }

  const serviceAccount = readServiceAccountFromEnv();
  return initializeApp({
    credential: cert(serviceAccount),
    projectId: projectIdFromEnv() ?? serviceAccount.projectId,
    storageBucket,
  });
}
