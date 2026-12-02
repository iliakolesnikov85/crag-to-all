import { createHash } from 'node:crypto';
import type { CragData } from '@crag-to-all/shared-crag';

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

/**
 * SHA-256 of the content an offline pack shows: the assembled crag without
 * write stamps (`version`, `updatedAt`) on the crag or its sectors.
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
  const content = { ...crag, sectors: sectors.map(withoutWriteStamps) };
  return createHash('sha256').update(JSON.stringify(content, sortKeys)).digest('hex');
}
