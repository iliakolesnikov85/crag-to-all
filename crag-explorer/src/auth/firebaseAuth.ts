import { PROFILE_NAME_MAX_LENGTH } from '@crag-to-all/shared-crag';
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  FacebookAuthProvider,
  GoogleAuthProvider,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import { reportError } from '../api/errorReporter';
import { AUTH_EMULATOR_URL, firebaseWebConfig, isAuthEnabled, isAuthEmulatorEnabled } from './config';
import { readMemberships } from './memberships';
import { getAuthAccount, isAuthReady, setAuthAccount, type AuthAccount } from './session';

const AUTH_NOT_CONFIGURED = 'Sign-in is not configured.';
/**
 * How long a page load waits for the signed-in account's claims and
 * memberships before the app opens with a basic account. Matches the other
 * network fallbacks, so saved offline crags open on a weak signal.
 */
const ACCOUNT_READ_TIMEOUT_MS = 7000;

let firebaseApp: FirebaseApp | null = null;
let auth: Auth | null = null;
let sessionGeneration = 0;

function visibleDisplayName(value: string | null | undefined): string | null {
  const name = value?.trim() ?? '';
  return name || null;
}

/**
 * Copies a saved name onto the signed-in account.
 * Sign-in can store a blank name before createAccount finishes updateProfile.
 */
function publishDisplayName(uid: string, displayName: string | null): void {
  const existing = getAuthAccount();
  if (!existing || existing.uid !== uid) return;
  setAuthAccount({
    ...existing,
    displayName,
  });
}

function emulatorAlreadyConnected(error: unknown): boolean {
  return !!error
    && typeof error === 'object'
    && 'code' in error
    && (error as { code: unknown }).code === 'auth/emulator-config-failed';
}

function firebaseApplication(): FirebaseApp {
  if (firebaseApp) return firebaseApp;
  if (getApps().length > 0) {
    firebaseApp = getApp();
    return firebaseApp;
  }
  const config = firebaseWebConfig();
  if (!config) {
    throw new Error(AUTH_NOT_CONFIGURED);
  }
  firebaseApp = initializeApp(config);
  return firebaseApp;
}

function getFirebaseAuth(): Auth {
  if (!isAuthEnabled()) {
    throw new Error(AUTH_NOT_CONFIGURED);
  }
  if (auth) return auth;
  const next = getAuth(firebaseApplication());
  if (isAuthEmulatorEnabled()) {
    try {
      connectAuthEmulator(next, AUTH_EMULATOR_URL, { disableWarnings: true });
    } catch (error) {
      if (!emulatorAlreadyConnected(error)) {
        console.error('Failed to connect sign-in:', error);
        throw error;
      }
      // Vite can reload this module after the Auth instance is already connected.
      console.warn('Sign-in was already connected:', error);
    }
  }
  auth = next;
  return auth;
}

async function toAuthAccount(user: User): Promise<AuthAccount> {
  // Refresh once per sign-in, including a page reload. A claim edited in the
  // Auth emulator is copied into this token. Later writes reuse the cached token.
  const result = await user.getIdTokenResult(true);
  const superadmin = result.claims.superadmin === true;
  let roles: AuthAccount['roles'] = null;
  if (!superadmin) {
    try {
      roles = await readMemberships(await user.getIdToken());
    } catch (error) {
      // The account opens without crag roles. The reporter skips API errors and network failures.
      console.error('Failed to read crag membership:', error);
      reportError(error, 'auth', { context: { step: 'memberships' } });
    }
  }
  return {
    uid: user.uid,
    email: user.email,
    displayName: visibleDisplayName(user.displayName),
    emailVerified: user.emailVerified === true,
    superadmin,
    roles,
    getIdToken: () => user.getIdToken(),
  };
}

/** The account without claims or memberships: no superadmin, no crag roles. */
function basicAuthAccount(user: User): AuthAccount {
  return {
    uid: user.uid,
    email: user.email,
    displayName: visibleDisplayName(user.displayName),
    emailVerified: user.emailVerified === true,
    superadmin: false,
    roles: null,
    getIdToken: () => user.getIdToken(),
  };
}

/**
 * The token refresh and the membership read can hang for a minute on a weak
 * signal, and the crag list waits until sign-in is ready. So if they are not
 * done in time, the page load goes on with the basic account, and the full one
 * replaces it when it arrives.
 */
async function publishAuthAccount(user: User, generation: number): Promise<void> {
  const isCurrent = () => generation === sessionGeneration;
  const fallback = setTimeout(() => {
    if (!isCurrent() || isAuthReady()) return;
    console.warn('Sign-in claims are slow; continuing without them for now.');
    setAuthAccount(basicAuthAccount(user));
  }, ACCOUNT_READ_TIMEOUT_MS);
  try {
    const account = await toAuthAccount(user);
    if (isCurrent()) setAuthAccount(account);
  } catch (error) {
    console.error('Failed to read sign-in claims:', error);
    reportError(error, 'auth', { context: { step: 'claims' } });
    if (isCurrent()) setAuthAccount(basicAuthAccount(user));
  } finally {
    clearTimeout(fallback);
  }
}

export async function readIdToken(): Promise<string | null> {
  if (!isAuthEnabled()) return null;
  const current = getFirebaseAuth().currentUser;
  if (!current) return null;
  return current.getIdToken();
}

export function startAuthListener(): () => void {
  if (!isAuthEnabled()) {
    setAuthAccount(null);
    return () => undefined;
  }
  return onAuthStateChanged(
    getFirebaseAuth(),
    (user) => {
      const generation = ++sessionGeneration;
      if (!user) {
        setAuthAccount(null);
        return;
      }
      void publishAuthAccount(user, generation);
    },
    (error) => {
      console.error('Firebase Auth state failed:', error);
      reportError(error, 'auth', { context: { step: 'state' } });
      if (!isAuthReady()) setAuthAccount(null);
    },
  );
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  await signInWithEmailAndPassword(getFirebaseAuth(), email, password);
}

export async function createAccount(
  email: string,
  password: string,
  displayName = '',
): Promise<void> {
  const credential = await createUserWithEmailAndPassword(getFirebaseAuth(), email, password);
  // The limit crag-api keeps for profile names, so the Profile dialog can save
  // this name again as it is.
  const name = visibleDisplayName(displayName.trim().slice(0, PROFILE_NAME_MAX_LENGTH));
  if (name) {
    await updateProfile(credential.user, { displayName: name });
    publishDisplayName(credential.user.uid, name);
  }
  try {
    await sendEmailVerification(credential.user);
  } catch (error) {
    // The account exists. Profile can send the link again.
    console.error('Failed to send the verification email:', error);
  }
}

/**
 * Shows a name that crag-api saved for the signed-in user, then reloads the
 * Firebase user and refreshes its ID token so both carry the name too. A
 * profile that crag-api creates later from the token then gets this name,
 * not the one before. A failure is only logged: the name is saved, and the
 * next page load reads it.
 */
export async function applySavedDisplayName(displayName: string | null): Promise<void> {
  const current = getFirebaseAuth().currentUser;
  if (!current) return;
  publishDisplayName(current.uid, visibleDisplayName(displayName));
  try {
    await current.reload();
    await current.getIdToken(true);
  } catch (error) {
    console.error('Failed to refresh the user after saving the name:', error);
  }
}

export async function sendVerificationEmail(): Promise<void> {
  const current = getFirebaseAuth().currentUser;
  if (!current) {
    throw new Error('Sign in before sending a verification email.');
  }
  await sendEmailVerification(current);
}

/** Reloads the Firebase user and keeps memberships already stored on the session. */
export async function refreshEmailVerified(): Promise<void> {
  if (!isAuthEnabled()) return;
  const current = getFirebaseAuth().currentUser;
  if (!current || current.emailVerified) return;
  try {
    await current.reload();
  } catch (error) {
    console.error('Failed to refresh email verification:', error);
    return;
  }
  // reload() updates this user in place. Read it again so emailVerified is not
  // still typed as the false value from the check above.
  const refreshed = getFirebaseAuth().currentUser;
  if (!refreshed?.emailVerified) return;
  const existing = getAuthAccount();
  if (!existing || existing.uid !== refreshed.uid) return;
  setAuthAccount({
    ...existing,
    email: refreshed.email,
    emailVerified: true,
  });
}

export async function signInWithGoogle(): Promise<void> {
  await signInWithPopup(getFirebaseAuth(), new GoogleAuthProvider());
}

export async function signInWithFacebook(): Promise<void> {
  const provider = new FacebookAuthProvider();
  provider.addScope('email');
  await signInWithPopup(getFirebaseAuth(), provider);
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(getFirebaseAuth(), email);
}

export async function signOutCurrentUser(): Promise<void> {
  await signOut(getFirebaseAuth());
}
