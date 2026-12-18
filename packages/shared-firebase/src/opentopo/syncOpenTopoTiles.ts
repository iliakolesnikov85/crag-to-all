import { zipSync } from 'fflate';
import { opentopoPackPath, type BBox, type OpenTopoTilePackInfo } from '@crag-to-all/shared-crag';
import type { OpenTopoPackStorage } from './packStorage';
import { downloadTiles } from './tileDownload';
import {
  bboxToTuple,
  planTilePack,
  tilePackStatus,
  TILE_PACK_MAX_BYTES,
  TILE_PACK_VERSION,
  type TilePackPlan,
} from './tilePackPlan';

function toMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/**
 * Whether the stored pack can be kept. The zip and the metadata are written
 * one after the other, and a backup restore brings back only the metadata. A
 * zip that is missing, or whose size is not archiveBytes, is not this pack:
 * clients would unpack the wrong tile count and retry forever. Rebuild it.
 */
async function storedPackIsCurrent(
  storage: Pick<OpenTopoPackStorage, 'fileSize'>,
  cragId: string,
  requiredBbox: BBox,
  existingPack: OpenTopoTilePackInfo,
): Promise<boolean> {
  const status = tilePackStatus(existingPack, requiredBbox);
  if (status.kind === 'outdated') {
    console.log(`OpenTopo pack for ${cragId} is outdated (${status.reason}) — rebuilding.`);
    return false;
  }
  if (status.kind !== 'up-to-date') return false;

  const zipBytes = await storage.fileSize(opentopoPackPath(cragId));
  if (zipBytes === existingPack.archiveBytes) {
    console.log(`OpenTopo tiles up to date for ${cragId} (${existingPack.tileCount} tiles)`);
    return true;
  }
  console.warn(
    zipBytes === undefined
      ? `OpenTopo pack for ${cragId} is current but its zip is not in Storage — rebuilding.`
      : `OpenTopo pack for ${cragId} is current but its zip is ${zipBytes} bytes, not ${existingPack.archiveBytes} — rebuilding.`,
  );
  return false;
}

function logPlan(cragId: string, plan: TilePackPlan): void {
  const zooms = `z${plan.zoomMin}–${plan.zoomMax}`;
  if (plan.estimatedBytes > TILE_PACK_MAX_BYTES) {
    console.warn(
      `Crag "${cragId}" tile pack estimate ${toMb(plan.estimatedBytes)} MB exceeds 10 MB cap at ${zooms} (${plan.tiles.length} tiles) — fetching anyway.`,
    );
  }
  console.log(
    `Fetching OpenTopo tiles for ${cragId}: ${plan.widthKm.toFixed(1)}×${plan.heightKm.toFixed(1)} km, ${zooms}, ${plan.tiles.length} tiles, ~${toMb(plan.estimatedBytes)} MB estimated`,
  );
}

/** Stores each PNG under its `z/x/y.png` path, uncompressed: PNGs are already compressed. */
function zipTiles(pngByPath: ReadonlyMap<string, Uint8Array>): Buffer {
  const zipInput: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [path, bytes] of pngByPath) {
    zipInput[path] = [bytes, { level: 0 }];
  }
  return Buffer.from(zipSync(zipInput));
}

export interface PreparedOpenTopoPack {
  info: OpenTopoTilePackInfo;
  /** Set when the live zip must be replaced. Absent when the stored pack is already current. */
  zip?: Buffer;
}

/**
 * OpenTopoMap did not deliver a tile: it timed out, did not connect, or kept
 * answering with an error other than 404 or 410. A run over many crags can
 * stop when crags in a row get no tile at all, rather than wait out the same
 * outage on every crag.
 */
export class OpenTopoUnavailableError extends Error {
  override name = 'OpenTopoUnavailableError';

  constructor(
    message: string,
    /** Tiles that arrived before the crag failed. More than 0 shows OpenTopoMap still answers. */
    readonly tilesDelivered: number,
  ) {
    super(message);
  }
}

/**
 * Downloads and zips tiles when the stored pack is missing or outdated.
 * Reads Storage only to check that the stored zip matches a current pack. Does
 * not write the live pack object: call `publishOpenTopoPack` for that.
 * Returns undefined when the crag has no coordinates or its area is too large.
 * Throws `OpenTopoUnavailableError` when a tile still fails after its retries,
 * so a partial pack is never returned as current. The next run tries again.
 */
export async function syncOpenTopoTiles(
  storage: Pick<OpenTopoPackStorage, 'fileSize'>,
  cragId: string,
  requiredBbox: BBox | null,
  existingPack?: OpenTopoTilePackInfo,
): Promise<PreparedOpenTopoPack | undefined> {
  if (!requiredBbox) {
    console.warn(`Crag "${cragId}" has no coordinates — skipping OpenTopo tiles.`);
    return undefined;
  }

  const plan = planTilePack(requiredBbox);
  if ('tooLargeSpanDeg' in plan) {
    console.warn(
      `Crag "${cragId}" area too large for tile pack (span ${plan.tooLargeSpanDeg.toFixed(2)}°) — skipping.`,
    );
    return undefined;
  }

  if (existingPack && (await storedPackIsCurrent(storage, cragId, requiredBbox, existingPack))) {
    return { info: existingPack };
  }

  logPlan(cragId, plan);
  const downloaded = await downloadTiles(plan.tiles);

  if (downloaded.failure !== undefined) {
    throw new OpenTopoUnavailableError(
      `OpenTopo tile sync for ${cragId} failed: OpenTopoMap did not deliver tile ${downloaded.failure}`,
      downloaded.pngByPath.size,
    );
  }
  const packedCount = downloaded.pngByPath.size;
  if (packedCount === 0) {
    throw new Error(
      `OpenTopo tile sync for ${cragId} failed: all ${plan.tiles.length} tiles could not be downloaded`,
    );
  }
  if (downloaded.refusedCount > 0) {
    console.warn(
      `OpenTopo tile sync for ${cragId}: skipped ${downloaded.refusedCount}/${plan.tiles.length} tiles the server refused, continuing with ${packedCount}`,
    );
  }

  const zip = zipTiles(downloaded.pngByPath);
  const info: OpenTopoTilePackInfo = {
    bbox: bboxToTuple(plan.bbox),
    zoomMin: plan.zoomMin,
    zoomMax: plan.zoomMax,
    packVersion: TILE_PACK_VERSION,
    fetchedAt: Date.now(),
    tileCount: packedCount,
    totalBytes: downloaded.totalBytes,
    archiveBytes: zip.length,
  };

  console.log(
    `OpenTopo tiles for ${cragId}: packed ${info.tileCount} tiles, ${toMb(info.totalBytes)} MB PNGs → ${toMb(info.archiveBytes)} MB zip`,
  );

  return { info, zip };
}
