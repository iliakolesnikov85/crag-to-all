import { describe, expect, it, vi } from 'vitest';
import { reportError } from '../api/errorReporter';
import { getAuthAccount, isAuthReady, isSignedIn, setAuthAccount, setAuthPending } from './session';
import {
  applySavedDisplayName,
  createAccount,
  readIdToken,
  refreshEmailVerified,
  sendPasswordReset,
  sendVerificationEmail,
  signInWithEmail,
  signInWithFacebook,
  signInWithGoogle,
  signOutCurrentUser,
  startAuthListener,
} from './firebaseAuth';

const firebaseMocks = vi.hoisted(() => {
  class FacebookAuthProvider {
    readonly scopes: string[] = [];

    addScope(scope: string): this {
      this.scopes.push(scope);
      return this;
    }
  }

  class GoogleAuthProvider {}

  const authInstance: {
    currentUser: {
      uid?: string;
      email?: string | null;
      emailVerified?: boolean;
      reload?: () => Promise<void>;
      getIdToken: () => Promise<string>;
    } | null;
  } = { currentUser: null };

  return {
    FacebookAuthProvider,
    GoogleAuthProvider,
    authInstance,
    initializeApp: vi.fn(() => ({ name: '[DEFAULT]' })),
    getApps: vi.fn(() => []),
    getApp: vi.fn(() => ({ name: '[DEFAULT]' })),
    getAuth: vi.fn(() => authInstance),
    connectAuthEmulator: vi.fn(),
    signInWithEmailAndPassword: vi.fn(async () => ({})),
    createUserWithEmailAndPassword: vi.fn(async () => ({ user: { uid: 'new-user' } })),
    updateProfile: vi.fn(async () => undefined),
    signInWithPopup: vi.fn(async (_auth: unknown, _provider: object) => ({})),
    sendEmailVerification: vi.fn(async () => undefined),
    sendPasswordResetEmail: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    onAuthStateChanged: vi.fn((
      _auth: unknown,
      _next: (user: unknown) => void,
      _error?: (failure: unknown) => void,
    ) => () => undefined),
    isAuthEmulatorEnabled: vi.fn(() => true),
    isAuthEnabled: vi.fn(() => true),
    firebaseWebConfig: vi.fn((): {
      apiKey: string;
      authDomain: string;
      projectId: string;
      appId?: string;
    } | null => ({
      apiKey: 'demo-api-key',
      authDomain: 'crag-to-all.firebaseapp.com',
      projectId: 'crag-to-all',
    })),
  };
});

vi.mock('firebase/app', () => ({
  getApp: firebaseMocks.getApp,
  getApps: firebaseMocks.getApps,
  initializeApp: firebaseMocks.initializeApp,
}));

vi.mock('firebase/auth', () => ({
  FacebookAuthProvider: firebaseMocks.FacebookAuthProvider,
  GoogleAuthProvider: firebaseMocks.GoogleAuthProvider,
  connectAuthEmulator: firebaseMocks.connectAuthEmulator,
  createUserWithEmailAndPassword: firebaseMocks.createUserWithEmailAndPassword,
  getAuth: firebaseMocks.getAuth,
  onAuthStateChanged: firebaseMocks.onAuthStateChanged,
  sendEmailVerification: firebaseMocks.sendEmailVerification,
  sendPasswordResetEmail: firebaseMocks.sendPasswordResetEmail,
  signInWithEmailAndPassword: firebaseMocks.signInWithEmailAndPassword,
  signInWithPopup: firebaseMocks.signInWithPopup,
  signOut: firebaseMocks.signOut,
  updateProfile: firebaseMocks.updateProfile,
}));

const DEMO_WEB_CONFIG = {
  apiKey: 'demo-api-key',
  authDomain: 'crag-to-all.firebaseapp.com',
  projectId: 'crag-to-all',
};

vi.mock('../api/errorReporter', () => ({ reportError: vi.fn() }));

vi.mock('./config', () => ({
  AUTH_EMULATOR_URL: 'http://127.0.0.1:9099',
  isAuthEmulatorEnabled: firebaseMocks.isAuthEmulatorEnabled,
  isAuthEnabled: firebaseMocks.isAuthEnabled,
  firebaseWebConfig: firebaseMocks.firebaseWebConfig,
}));

describe('firebaseAuth', () => {
  it('connects the Auth emulator once and signs in against it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    firebaseMocks.isAuthEmulatorEnabled.mockReturnValue(true);
    firebaseMocks.isAuthEnabled.mockReturnValue(true);
    firebaseMocks.firebaseWebConfig.mockReturnValue(DEMO_WEB_CONFIG);

    try {
      await expect(readIdToken()).resolves.toBeNull();
      await signInWithEmail('ada@example.com', 'secret1');

      expect(firebaseMocks.initializeApp).toHaveBeenCalledTimes(1);
      expect(firebaseMocks.initializeApp).toHaveBeenCalledWith(DEMO_WEB_CONFIG);
      expect(firebaseMocks.connectAuthEmulator).toHaveBeenCalledTimes(1);
      expect(firebaseMocks.connectAuthEmulator).toHaveBeenCalledWith(
        firebaseMocks.authInstance,
        'http://127.0.0.1:9099',
        { disableWarnings: true },
      );
      expect(firebaseMocks.signInWithEmailAndPassword).toHaveBeenCalledWith(
        firebaseMocks.authInstance,
        'ada@example.com',
        'secret1',
      );
      await createAccount('new@example.com', 'secret1');
      expect(firebaseMocks.createUserWithEmailAndPassword).toHaveBeenCalledWith(
        firebaseMocks.authInstance,
        'new@example.com',
        'secret1',
      );
      expect(firebaseMocks.updateProfile).not.toHaveBeenCalled();
      expect(firebaseMocks.sendEmailVerification).toHaveBeenCalledWith({ uid: 'new-user' });
      await createAccount('named@example.com', 'secret1', '  Ada Lovelace  ');
      expect(firebaseMocks.updateProfile).toHaveBeenCalledWith(
        { uid: 'new-user' },
        { displayName: 'Ada Lovelace' },
      );
      expect(firebaseMocks.sendEmailVerification).toHaveBeenCalledTimes(2);

      await signInWithGoogle();
      const googleCall = firebaseMocks.signInWithPopup.mock.calls[0];
      expect(googleCall?.[0]).toBe(firebaseMocks.authInstance);
      expect(googleCall?.[1]).toBeInstanceOf(firebaseMocks.GoogleAuthProvider);

      await signInWithFacebook();
      const facebookCall = firebaseMocks.signInWithPopup.mock.calls[1];
      expect(facebookCall?.[0]).toBe(firebaseMocks.authInstance);
      expect(facebookCall?.[1]).toBeInstanceOf(firebaseMocks.FacebookAuthProvider);
      expect((facebookCall?.[1] as { scopes: string[] }).scopes).toEqual(['email']);

      await sendPasswordReset('ada@example.com');
      expect(firebaseMocks.sendPasswordResetEmail).toHaveBeenCalledWith(
        firebaseMocks.authInstance,
        'ada@example.com',
      );

      await signOutCurrentUser();
      expect(firebaseMocks.signOut).toHaveBeenCalledWith(firebaseMocks.authInstance);
      expect(firebaseMocks.connectAuthEmulator).toHaveBeenCalledTimes(1);
      expect(firebaseMocks.initializeApp).toHaveBeenCalledTimes(1);

      await expect(readIdToken()).resolves.toBeNull();
      firebaseMocks.authInstance.currentUser = { getIdToken: async () => 'id-token' };
      await expect(readIdToken()).resolves.toBe('id-token');

      type FirebaseUser = {
        uid: string;
        email: string | null;
        displayName?: string | null;
        emailVerified?: boolean;
        getIdToken: () => Promise<string>;
        getIdTokenResult: (forceRefresh?: boolean) => Promise<{ claims: { superadmin?: unknown } }>;
      };
      let observer: ((user: FirebaseUser | null) => void) | undefined;
      let onError: ((failure: Error) => void) | undefined;
      firebaseMocks.onAuthStateChanged.mockImplementation((
        _auth: unknown,
        next: (user: FirebaseUser | null) => void,
        failure?: (listenerError: Error) => void,
      ) => {
        observer = next;
        onError = failure;
        return () => {
          observer = undefined;
        };
      });

      const stop = startAuthListener();
      observer?.(null);
      expect(isSignedIn()).toBe(false);
      const superadminToken = vi.fn(async () => ({ claims: { superadmin: true } }));
      observer?.({
        uid: 'user-1',
        email: 'ada@example.com',
        displayName: '  Ada  ',
        emailVerified: true,
        getIdToken: async () => 'token',
        getIdTokenResult: superadminToken,
      });
      await vi.waitFor(() => {
        expect(getAuthAccount()?.superadmin).toBe(true);
      });
      expect(getAuthAccount()?.emailVerified).toBe(true);
      expect(getAuthAccount()?.displayName).toBe('Ada');
      expect(superadminToken).toHaveBeenCalledWith(true);
      onError?.(new Error('listener down'));
      expect(error).toHaveBeenCalledWith('Firebase Auth state failed:', expect.any(Error));
      observer?.({
        uid: 'user-1',
        email: 'ada@example.com',
        getIdToken: async () => 'token',
        getIdTokenResult: async () => ({ claims: { superadmin: 'true' } }),
      });
      await vi.waitFor(() => {
        expect(getAuthAccount()?.superadmin).toBe(false);
      });
      expect(isSignedIn()).toBe(true);
      expect(getAuthAccount()?.roles).toBeNull();
      expect(error).toHaveBeenCalledWith('Failed to read crag membership:', expect.any(Error));
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), 'auth', { context: { step: 'memberships' } });
      observer?.({
        uid: 'user-2',
        email: 'bea@example.com',
        emailVerified: false,
        getIdToken: async () => 'token',
        getIdTokenResult: async () => {
          throw new Error('claims unavailable');
        },
      });
      await vi.waitFor(() => {
        expect(getAuthAccount()?.uid).toBe('user-2');
      });
      expect(getAuthAccount()?.superadmin).toBe(false);
      expect(getAuthAccount()?.emailVerified).toBe(false);
      expect(getAuthAccount()?.displayName).toBeNull();
      expect(error).toHaveBeenCalledWith('Failed to read sign-in claims:', expect.any(Error));
      observer?.(null);
      expect(isSignedIn()).toBe(false);
      stop();
      expect(observer).toBeUndefined();
    } finally {
      firebaseMocks.authInstance.currentUser = null;
      firebaseMocks.isAuthEmulatorEnabled.mockReturnValue(true);
      firebaseMocks.isAuthEnabled.mockReturnValue(true);
      firebaseMocks.firebaseWebConfig.mockReturnValue(DEMO_WEB_CONFIG);
      setAuthAccount(null);
      error.mockRestore();
    }
  });

  it('opens the app with a basic account when claims are slow on page load', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let observer: ((user: unknown) => void) | undefined;
    firebaseMocks.onAuthStateChanged.mockImplementation((
      _auth: unknown,
      next: (user: unknown) => void,
    ) => {
      observer = next;
      return () => {
        observer = undefined;
      };
    });
    let resolveToken: (result: { claims: { superadmin: boolean } }) => void = () => undefined;
    const slowToken = new Promise<{ claims: { superadmin: boolean } }>((resolve) => {
      resolveToken = resolve;
    });

    try {
      setAuthPending();
      const stop = startAuthListener();
      observer?.({
        uid: 'slow-user',
        email: 'slow@example.com',
        emailVerified: true,
        getIdToken: async () => 'token',
        getIdTokenResult: () => slowToken,
      });
      await vi.advanceTimersByTimeAsync(6999);
      expect(isAuthReady()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(isAuthReady()).toBe(true);
      expect(getAuthAccount()).toMatchObject({ uid: 'slow-user', superadmin: false, roles: null });

      resolveToken({ claims: { superadmin: true } });
      await vi.waitFor(() => {
        expect(getAuthAccount()?.superadmin).toBe(true);
      });
      stop();
    } finally {
      vi.useRealTimers();
      setAuthAccount(null);
      warn.mockRestore();
    }
  });

  it('signs in against the production web config without the Auth emulator', async () => {
    vi.resetModules();
    const productionConfig = {
      apiKey: 'real-api-key',
      authDomain: 'crag-to-all.firebaseapp.com',
      projectId: 'crag-to-all',
      appId: '1:123:web:abc',
    };
    firebaseMocks.isAuthEmulatorEnabled.mockReturnValue(false);
    firebaseMocks.isAuthEnabled.mockReturnValue(true);
    firebaseMocks.firebaseWebConfig.mockReturnValue(productionConfig);
    firebaseMocks.connectAuthEmulator.mockClear();
    firebaseMocks.initializeApp.mockClear();
    firebaseMocks.getAuth.mockClear();
    firebaseMocks.signInWithEmailAndPassword.mockClear();

    const auth = await import('./firebaseAuth');
    try {
      await auth.signInWithEmail('ada@example.com', 'secret1');
      expect(firebaseMocks.initializeApp).toHaveBeenCalledTimes(1);
      expect(firebaseMocks.initializeApp).toHaveBeenCalledWith(productionConfig);
      expect(firebaseMocks.connectAuthEmulator).not.toHaveBeenCalled();
      expect(firebaseMocks.signInWithEmailAndPassword).toHaveBeenCalledWith(
        firebaseMocks.authInstance,
        'ada@example.com',
        'secret1',
      );
    } finally {
      firebaseMocks.isAuthEmulatorEnabled.mockReturnValue(true);
      firebaseMocks.isAuthEnabled.mockReturnValue(true);
      firebaseMocks.firebaseWebConfig.mockReturnValue(DEMO_WEB_CONFIG);
    }
  });

  it('does not contact Firebase Auth when sign-in is not configured', async () => {
    vi.resetModules();
    firebaseMocks.isAuthEmulatorEnabled.mockReturnValue(false);
    firebaseMocks.isAuthEnabled.mockReturnValue(false);
    firebaseMocks.firebaseWebConfig.mockReturnValue(null);
    firebaseMocks.connectAuthEmulator.mockClear();
    firebaseMocks.initializeApp.mockClear();
    firebaseMocks.getAuth.mockClear();
    firebaseMocks.signInWithEmailAndPassword.mockClear();
    firebaseMocks.createUserWithEmailAndPassword.mockClear();
    firebaseMocks.updateProfile.mockClear();
    firebaseMocks.signInWithPopup.mockClear();
    firebaseMocks.sendEmailVerification.mockClear();
    firebaseMocks.sendPasswordResetEmail.mockClear();
    firebaseMocks.signOut.mockClear();
    firebaseMocks.onAuthStateChanged.mockClear();

    const auth = await import('./firebaseAuth');
    try {
      await expect(auth.signInWithEmail('ada@example.com', 'secret1')).rejects.toThrow(
        /not configured/,
      );
      await expect(auth.createAccount('ada@example.com', 'secret1')).rejects.toThrow(
        /not configured/,
      );
      await expect(auth.signInWithGoogle()).rejects.toThrow(/not configured/);
      await expect(auth.signInWithFacebook()).rejects.toThrow(/not configured/);
      await expect(auth.sendPasswordReset('ada@example.com')).rejects.toThrow(/not configured/);
      await expect(auth.sendVerificationEmail()).rejects.toThrow(/not configured/);
      await expect(auth.applySavedDisplayName('Ada')).rejects.toThrow(/not configured/);
      await expect(auth.refreshEmailVerified()).resolves.toBeUndefined();
      await expect(auth.signOutCurrentUser()).rejects.toThrow(/not configured/);
      await expect(auth.readIdToken()).resolves.toBeNull();
      auth.startAuthListener()();

      expect(firebaseMocks.initializeApp).not.toHaveBeenCalled();
      expect(firebaseMocks.getAuth).not.toHaveBeenCalled();
      expect(firebaseMocks.connectAuthEmulator).not.toHaveBeenCalled();
      expect(firebaseMocks.signInWithEmailAndPassword).not.toHaveBeenCalled();
      expect(firebaseMocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
      expect(firebaseMocks.updateProfile).not.toHaveBeenCalled();
      expect(firebaseMocks.signInWithPopup).not.toHaveBeenCalled();
      expect(firebaseMocks.sendEmailVerification).not.toHaveBeenCalled();
      expect(firebaseMocks.sendPasswordResetEmail).not.toHaveBeenCalled();
      expect(firebaseMocks.signOut).not.toHaveBeenCalled();
      expect(firebaseMocks.onAuthStateChanged).not.toHaveBeenCalled();
    } finally {
      firebaseMocks.isAuthEmulatorEnabled.mockReturnValue(true);
      firebaseMocks.isAuthEnabled.mockReturnValue(true);
      firebaseMocks.firebaseWebConfig.mockReturnValue(DEMO_WEB_CONFIG);
    }
  });

  it('keeps the new account when the verification email fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('mail down');
    firebaseMocks.sendEmailVerification.mockRejectedValueOnce(failure);
    try {
      await expect(createAccount('new@example.com', 'secret1')).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith('Failed to send the verification email:', failure);
    } finally {
      firebaseMocks.sendEmailVerification.mockResolvedValue(undefined);
      error.mockRestore();
    }
  });

  it('sends a verification email for the signed-in user', async () => {
    const currentUser = {
      getIdToken: async () => 'id-token',
      emailVerified: false,
    };
    firebaseMocks.authInstance.currentUser = currentUser;
    try {
      await sendVerificationEmail();
      expect(firebaseMocks.sendEmailVerification).toHaveBeenCalledWith(currentUser);
    } finally {
      firebaseMocks.authInstance.currentUser = null;
    }
  });

  it('marks the signed-in account verified without dropping memberships', async () => {
    const roles = { roshka: 'admin' as const };
    setAuthAccount({
      uid: 'user-1',
      email: 'ada@example.com',
      emailVerified: false,
      superadmin: false,
      roles,
      getIdToken: async () => 'token',
    });
    const user = {
      uid: 'user-1',
      email: 'ada@example.com',
      emailVerified: false,
      getIdToken: async () => 'token',
      reload: vi.fn(async () => {
        user.emailVerified = true;
      }),
    };
    firebaseMocks.authInstance.currentUser = user;
    try {
      await refreshEmailVerified();
      expect(user.reload).toHaveBeenCalledTimes(1);
      expect(getAuthAccount()?.emailVerified).toBe(true);
      expect(getAuthAccount()?.roles).toBe(roles);
    } finally {
      firebaseMocks.authInstance.currentUser = null;
      setAuthAccount(null);
    }
  });

  it('keeps the create-account name when sign-in already stored a blank name', async () => {
    const roles = { roshka: 'admin' as const };
    setAuthAccount({
      uid: 'new-user',
      email: 'named@example.com',
      displayName: null,
      emailVerified: false,
      superadmin: false,
      roles,
      getIdToken: async () => 'token',
    });
    try {
      await createAccount('named@example.com', 'secret1', '  Ada Lovelace  ');
      expect(firebaseMocks.updateProfile).toHaveBeenCalledWith(
        { uid: 'new-user' },
        { displayName: 'Ada Lovelace' },
      );
      expect(getAuthAccount()?.displayName).toBe('Ada Lovelace');
      expect(getAuthAccount()?.roles).toBe(roles);
    } finally {
      setAuthAccount(null);
    }
  });

  it('keeps the create-account name when the sign-in listener stored a blank name first', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no api'));
    type CreatedUser = {
      uid: string;
      email: string;
      displayName: string | null;
      emailVerified: boolean;
      getIdToken: () => Promise<string>;
      getIdTokenResult: () => Promise<{ claims: { superadmin: boolean } }>;
    };
    let observer: ((user: CreatedUser | null) => void) | undefined;
    firebaseMocks.onAuthStateChanged.mockImplementation((
      _auth: unknown,
      next: (user: CreatedUser | null) => void,
    ) => {
      observer = next;
      return () => {
        observer = undefined;
      };
    });
    const user = {
      uid: 'new-user',
      email: 'named@example.com',
      displayName: null,
      emailVerified: false,
      getIdToken: async () => 'token',
      getIdTokenResult: async () => ({ claims: { superadmin: false } }),
    };
    firebaseMocks.createUserWithEmailAndPassword.mockImplementation(async () => {
      observer?.(user);
      await vi.waitFor(() => {
        expect(getAuthAccount()?.uid).toBe('new-user');
      });
      expect(getAuthAccount()?.displayName).toBeNull();
      return { user };
    });
    const stop = startAuthListener();
    try {
      await createAccount('named@example.com', 'secret1', '  Ada Lovelace  ');
      expect(getAuthAccount()?.displayName).toBe('Ada Lovelace');
      expect(getAuthAccount()?.emailVerified).toBe(false);
    } finally {
      stop();
      setAuthAccount(null);
      firebaseMocks.createUserWithEmailAndPassword.mockImplementation(async () => ({ user: { uid: 'new-user' } }));
      firebaseMocks.onAuthStateChanged.mockImplementation(() => () => undefined);
      fetchSpy.mockRestore();
      error.mockRestore();
    }
  });

  it('cuts a sign-up name to the profile name limit', async () => {
    firebaseMocks.updateProfile.mockClear();
    await createAccount('long@example.com', 'secret1', `  ${'a'.repeat(79)} ${'b'.repeat(20)}`);
    // 79 letters and the space fit. The trailing space is trimmed.
    expect(firebaseMocks.updateProfile).toHaveBeenCalledWith(
      { uid: 'new-user' },
      { displayName: 'a'.repeat(79) },
    );
  });

  it('skips the verification email when saving the new name fails', async () => {
    const failure = new Error('profile down');
    firebaseMocks.updateProfile.mockRejectedValueOnce(failure);
    firebaseMocks.sendEmailVerification.mockClear();
    try {
      await expect(createAccount('named@example.com', 'secret1', 'Ada')).rejects.toBe(failure);
      expect(firebaseMocks.sendEmailVerification).not.toHaveBeenCalled();
    } finally {
      firebaseMocks.updateProfile.mockResolvedValue(undefined);
    }
  });

  it('shows a saved display name on the signed-in account and refreshes the Firebase user', async () => {
    await expect(applySavedDisplayName('Ada')).resolves.toBeUndefined();
    setAuthAccount({
      uid: 'user-1',
      email: 'ada@example.com',
      emailVerified: true,
      superadmin: false,
      roles: { roshka: 'admin' },
      getIdToken: async () => 'token',
    });
    const currentUser = {
      uid: 'user-1',
      email: 'ada@example.com',
      getIdToken: vi.fn(async (_forceRefresh?: boolean) => 'token'),
      reload: vi.fn(async () => undefined),
    };
    firebaseMocks.authInstance.currentUser = currentUser;
    firebaseMocks.updateProfile.mockClear();
    try {
      await applySavedDisplayName('  Ada  ');
      expect(getAuthAccount()?.displayName).toBe('Ada');
      expect(getAuthAccount()?.roles).toEqual({ roshka: 'admin' });
      expect(currentUser.reload).toHaveBeenCalledTimes(1);
      // A new ID token carries the new name, for a profile crag-api creates from it.
      expect(currentUser.getIdToken).toHaveBeenCalledWith(true);
      await applySavedDisplayName(null);
      expect(getAuthAccount()?.displayName).toBeNull();
      // crag-api writes Firebase Auth. The browser never does for a name change.
      expect(firebaseMocks.updateProfile).not.toHaveBeenCalled();
    } finally {
      firebaseMocks.authInstance.currentUser = null;
      setAuthAccount(null);
    }
  });

  it('keeps the saved name shown when reloading the Firebase user fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    setAuthAccount({
      uid: 'user-1',
      email: 'ada@example.com',
      displayName: 'Old',
      emailVerified: true,
      superadmin: false,
      roles: null,
      getIdToken: async () => 'token',
    });
    const failure = new Error('offline');
    firebaseMocks.authInstance.currentUser = {
      uid: 'user-1',
      email: 'ada@example.com',
      getIdToken: async () => 'token',
      reload: vi.fn(async () => {
        throw failure;
      }),
    };
    try {
      await expect(applySavedDisplayName('Ada')).resolves.toBeUndefined();
      expect(getAuthAccount()?.displayName).toBe('Ada');
      expect(error).toHaveBeenCalledWith('Failed to refresh the user after saving the name:', failure);
    } finally {
      firebaseMocks.authInstance.currentUser = null;
      setAuthAccount(null);
      error.mockRestore();
    }
  });
});
