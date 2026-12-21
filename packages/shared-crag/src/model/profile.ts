/** Longest display name a user may save. A longer name from the sign-in provider is cut to this length. */
export const PROFILE_NAME_MAX_LENGTH = 80;

/** `PUT /api/me/profile` body and response. A null or blank name clears it. */
export interface MyProfile {
  name: string | null;
}
