import { createHash } from 'node:crypto';
import type { CragData, Route, Sector } from '@crag-to-all/shared-crag';

/** `JSON.stringify` replacer that writes object keys in sorted order. */
function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function withoutWriteStamps<T extends { version?: number; updatedAt?: string }>(
  value: T,
): Omit<T, 'version' | 'updatedAt'> {
  const { version: _version, updatedAt: _updatedAt, ...rest } = value;
  return rest;
}

function withoutAscentCount(route: Route): Omit<Route, 'ascentCount'> {
  const { ascentCount: _ascentCount, ...rest } = route;
  return rest;
}

function sectorContent(sector: Sector) {
  return { ...withoutWriteStamps(sector), routes: sector.routes.map(withoutAscentCount) };
}

/**
 * SHA-256 of the content an offline pack shows: the assembled crag without
 * write stamps (`version`, `updatedAt`) on the crag or its sectors.
 *
 * Each route's `ascentCount` does not count. It changes with every ascent
 * logged in the crag, and a saved pack keeps the count it was saved with.
 * `GET /api/crags/:id` sends counts and `/content-hash` does not, and both
 * must give the same hash.
 *
 * `opentopoTilePack` counts. The explorer only looks for a new tile pack when
 * the user updates a saved crag, so a new or rebuilt pack must change the hash.
 * A pack policy change therefore marks every saved pack with tiles outdated.
 *
 * Every field not named here counts, so a new public field changes the hash.
 * Only the server computes it. Changing what it covers marks every offline
 * pack outdated once.
 */
export function cragContentHash(data: CragData): string {
  const { contentHash: _contentHash, sectors, ...crag } = withoutWriteStamps(data);
  const content = { ...crag, sectors: sectors.map(sectorContent) };
  return createHash('sha256').update(JSON.stringify(content, sortKeys)).digest('hex');
}
