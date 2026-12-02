const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 5 * 60_000;

/**
 * How long to wait before asking the server again after `failures` failed
 * requests in a row (1 or more): 30 s, then twice as long each time, up to
 * 5 minutes.
 */
export function networkRetryDelay(failures: number): number {
  const doublings = Math.max(0, failures - 1);
  return Math.min(FIRST_RETRY_MS * 2 ** doublings, MAX_RETRY_MS);
}
