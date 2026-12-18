import { createHash } from 'node:crypto';
import type { CragGuide } from './guideData';

/** `JSON.stringify` replacer that writes object keys in sorted order. */
function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/**
 * Bump when the PDF views or styles change, so every stored guide is built
 * again on the next run.
 */
export const GUIDE_PDF_LAYOUT_VERSION = 1;

/** SHA-256 of the layout version and everything the guide prints. */
export function guideChecksum(guide: CragGuide): string {
  const content = { layout: GUIDE_PDF_LAYOUT_VERSION, guide };
  return createHash('sha256').update(JSON.stringify(content, sortKeys)).digest('hex');
}
