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
import { EmailNotVerifiedError } from './emailNotVerified';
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

/**
 * Signs out the account a sign-in has just reached, when its email is not
 * verified. A failed sign-out is only logged: the session already reads this
 * user as signed out, and no request carries its token.
 */
async function signOutUnverified(): Promise<void> {
  try {
    await signOut(getFirebaseAuth());
  } catch (error) {
    console.error('Failed to sign out an unverified account:', error);
  }
}

/**
 * A popup sign-in has no password to send a link with later, so an unverified
 * account gets a new link here, then is signed out.
 */
async function requireVerifiedPopupUser(user: User): Promise<void> {
  if (user.emailVerified) return;
  let linkSent = false;
  if (user.email) {
    try {
      await sendEmailVerification(user);
      linkSent = true;
    } catch (error) {
      console.error('Failed to send the verification email:', error);
    }
  }
  await signOutUnverified();
  throw new EmailNotVerifiedError(user.email, linkSent);
}

/** The signed-in user's token. Null for an unverified account, which crag-api refuses. */
export async function readIdToken(): Promise<string | null> {
  if (!isAuthEnabled()) return null;
  const current = getFirebaseAuth().currentUser;
  if (!current?.emailVerified) return null;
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
      // An unverified account is never a session. The sign-in that reached it
      // signs it out again, and a session saved before verification was
      // required reads as signed out.
      if (!user?.emailVerified) {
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

/** Rejects with `EmailNotVerifiedError`, signed out, when the account's email is not verified. */
export async function signInWithEmail(email: string, password: string): Promise<void> {
  const { user } = await signInWithEmailAndPassword(getFirebaseAuth(), email, password);
  if (user.emailVerified) return;
  await signOutUnverified();
  throw new EmailNotVerifiedError(user.email, false);
}

/**
 * Signs in to send the account a new verification link, then signs out. An
 * account verified since stays signed in, as after `signInWithEmail`.
 * Resolves true when it sent a link.
 */
export async function resendVerificationEmail(email: string, password: string): Promise<boolean> {
  const { user } = await signInWithEmailAndPassword(getFirebaseAuth(), email, password);
  if (user.emailVerified) return false;
  try {
    await sendEmailVerification(user);
  } finally {
    await signOutUnverified();
  }
  return true;
}

/**
 * Creates the account, sends its verification link, and signs out: the
 * account signs in once its email is verified. Resolves true when the link
 * was sent. When it was not, a sign-in offers to send it again. A name that
 * could not be saved is only logged: the account exists, and the Profile
 * dialog can set the name after sign-in.
 */
export async function createAccount(
  email: string,
  password: string,
  displayName = '',
): Promise<boolean> {
  const { user } = await createUserWithEmailAndPassword(getFirebaseAuth(), email, password);
  try {
    // The limit crag-api keeps for profile names, so the Profile dialog can
    // save this name again as it is.
    const name = visibleDisplayName(displayName.trim().slice(0, PROFILE_NAME_MAX_LENGTH));
    if (name) {
      try {
        await updateProfile(user, { displayName: name });
      } catch (error) {
        console.error('Failed to save the new account name:', error);
      }
    }
    try {
      await sendEmailVerification(user);
      return true;
    } catch (error) {
      console.error('Failed to send the verification email:', error);
      return false;
    }
  } finally {
    await signOutUnverified();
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

/** Google verifies its accounts' emails, so this rarely rejects as `signInWithFacebook` can. */
export async function signInWithGoogle(): Promise<void> {
  const { user } = await signInWithPopup(getFirebaseAuth(), new GoogleAuthProvider());
  await requireVerifiedPopupUser(user);
}

/**
 * Firebase does not take a Facebook email as verified. An unverified one gets
 * a link and rejects with `EmailNotVerifiedError`, signed out. An account
 * with no email cannot sign in this way.
 */
export async function signInWithFacebook(): Promise<void> {
  const provider = new FacebookAuthProvider();
  provider.addScope('email');
  const { user } = await signInWithPopup(getFirebaseAuth(), provider);
  await requireVerifiedPopupUser(user);
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(getFirebaseAuth(), email);
}

/**
 * True when requests carry this user's token now. The session can lag behind
 * it: another tab's sign-in changes the token first.
 */
export function isCurrentUser(uid: string): boolean {
  return isAuthEnabled() && getFirebaseAuth().currentUser?.uid === uid;
}

export async function signOutCurrentUser(): Promise<void> {
  await signOut(getFirebaseAuth());
}
