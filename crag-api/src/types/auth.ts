/** Identity read from a verified Firebase ID token. */
export interface AuthCaller {
  uid: string;
  /** Trimmed address from the token, or null when the token has none. */
  email: string | null;
  emailVerified: boolean;
  /**
   * The display name the token was issued with, trimmed and cut to the
   * profile limit. Left out when the token has none. It can be older than the
   * account's name, so only a new profile takes it.
   */
  name?: string;
  /** True only when the custom claim `superadmin` is the boolean `true`. */
  superadmin: boolean;
}

/** Resolves to the caller when `idToken` is a valid Firebase ID token. Rejects otherwise. */
export interface IdTokenVerifier {
  verifyIdToken(idToken: string): Promise<AuthCaller>;
}

/** Firebase Auth profile used to label members and to resolve an email. */
export interface AuthAccountProfile {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  /** True when the account cannot sign in. */
  disabled: boolean;
}

/**
 * Account reads and changes against Firebase Auth.
 * Tests pass a stub. The server passes the Admin SDK implementation.
 */
export interface AuthDirectory {
  /** Exact email lookup. Null when no account uses that address. */
  findByEmail(email: string): Promise<AuthAccountProfile | null>;
  /** Profiles for these uids. Uids with no Auth user are omitted. */
  getByUids(uids: readonly string[]): Promise<AuthAccountProfile[]>;
  /** Sets the account's display name. Null removes it. */
  setName(uid: string, name: string | null): Promise<void>;
  /** Disables or enables the account in Firebase Auth. */
  setDisabled(uid: string, disabled: boolean): Promise<void>;
  /** Deletes the account. One that is already gone is not an error. */
  deleteUser(uid: string): Promise<void>;
}
