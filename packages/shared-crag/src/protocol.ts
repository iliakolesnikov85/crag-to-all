import { CRAG_DATA_PROTOCOL } from './types';

export type CragDataProtocolStatus = 'current' | 'older' | 'newer';

/**
 * Compares crag JSON with `CRAG_DATA_PROTOCOL`. A missing or non-number
 * `protocolVersion` counts as older.
 */
export function cragDataProtocolStatus(data: unknown): CragDataProtocolStatus {
  const version =
    typeof data === 'object' && data !== null
      ? (data as { protocolVersion?: unknown }).protocolVersion
      : undefined;
  if (typeof version !== 'number' || version < CRAG_DATA_PROTOCOL) return 'older';
  return version > CRAG_DATA_PROTOCOL ? 'newer' : 'current';
}
