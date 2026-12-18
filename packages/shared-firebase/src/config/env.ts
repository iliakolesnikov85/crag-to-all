/** The trimmed value of an environment variable, or undefined when it is unset or blank. */
export function envString(name: string): string | undefined {
  const trimmed = process.env[name]?.trim();
  return trimmed ? trimmed : undefined;
}

/** `1`/`true`/`yes` or `0`/`false`/`no`, any case. Throws for any other value. */
export function envBool(name: string, fallback: boolean): boolean {
  const value = envString(name)?.toLowerCase();
  if (value === undefined) return fallback;
  if (value === '1' || value === 'true' || value === 'yes') return true;
  if (value === '0' || value === 'false' || value === 'no') return false;
  throw new Error(`${name} must be a boolean`);
}
