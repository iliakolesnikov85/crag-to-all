export const EMAIL_NOT_VERIFIED_CODE = 'app/email-not-verified';

/**
 * A sign-in reached an account whose email is not verified yet. Such an
 * account never becomes a session: the sign-in signs it out again.
 */
export class EmailNotVerifiedError extends Error {
  readonly code = EMAIL_NOT_VERIFIED_CODE;
  /** The account's address. Null when it has none to verify. */
  readonly email: string | null;
  /** True when this sign-in sent a new verification link. */
  readonly linkSent: boolean;

  constructor(email: string | null, linkSent: boolean) {
    super('Verify your email address before signing in.');
    this.name = 'EmailNotVerifiedError';
    this.email = email;
    this.linkSent = linkSent;
  }
}
