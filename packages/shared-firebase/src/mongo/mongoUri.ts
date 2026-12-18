import { errorMessage } from '../util/errorMessage';

/** Whether the URI names a database user. */
export function uriHasUser(uri: string): boolean {
  try {
    return Boolean(new URL(uri).username);
  } catch {
    return uri.includes('@');
  }
}

/** Whether the URI is an Atlas one, which needs the database user and password in it. */
export function needsMongoCredentials(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return parsed.protocol === 'mongodb+srv:' || parsed.hostname.endsWith('.mongodb.net');
  } catch {
    return uri.startsWith('mongodb+srv:') || uri.includes('.mongodb.net');
  }
}

/** Hides userinfo. The last `@` in each authority separates credentials from the host. */
export function redactMongoUri(uri: string): string {
  return uri.replace(/mongodb(?:\+srv)?:\/\/([^/?#\s]*)/gi, (match, authority: string) => {
    const at = authority.lastIndexOf('@');
    if (at < 0) return match;
    const scheme = match.slice(0, match.length - authority.length);
    return `${scheme}***:***@${authority.slice(at + 1)}`;
  });
}

/** A copy of the error whose message and stack hide the URI's credentials. */
export function redactError(error: unknown, uri: string): Error {
  const scrub = (text: string) => redactMongoUri(text.split(uri).join(redactMongoUri(uri)));
  const redacted = new Error(scrub(errorMessage(error)));
  if (error instanceof Error) {
    redacted.name = error.name;
    if (error.stack) redacted.stack = scrub(error.stack);
  }
  return redacted;
}
