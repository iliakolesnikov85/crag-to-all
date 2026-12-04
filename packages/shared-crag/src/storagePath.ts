const CRAGS_PREFIX = 'crags';

/** Storage object path `crags/<cragId>/<parts...>`. */
export function cragStoragePath(cragId: string, ...parts: string[]): string {
  return [CRAGS_PREFIX, cragId, ...parts].join('/');
}

/** Storage object path of a crag's OpenTopo tile ZIP: `crags/<cragId>/tiles/opentopo/pack.zip`. */
export function opentopoPackPath(cragId: string): string {
  return cragStoragePath(cragId, 'tiles', 'opentopo', 'pack.zip');
}
