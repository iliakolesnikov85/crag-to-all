import { computeCragBounds } from '@crag-to-all/shared-crag';
import {
  OpenTopoUnavailableError,
  publishOpenTopoPack,
  syncOpenTopoTiles,
  type Db,
  type Filter,
  type OpenTopoPackStorage,
} from '@crag-to-all/shared-firebase';
import { cragsCol, sectorsCol } from '../store/collections';
import type { CragDocument } from '../types';

/**
 * Crags in a row that got no tile from OpenTopoMap before the run stops. Each
 * one costs about 2 minutes when OpenTopoMap times out, so an outage ends the
 * run in minutes, not at the job timeout. A crag that got tiles before one
 * failed does not count, so crags with one bad tile never block the crags
 * after them.
 */
const MAX_UNAVAILABLE_IN_A_ROW = 3;

type CragTileFields = Pick<CragDocument, '_id' | 'markers' | 'trails' | 'opentopoTilePack'>;

type CragTileOutcome = 'built' | 'current' | 'skipped';

async function syncCragTilePack(
  db: Db,
  storage: OpenTopoPackStorage,
  crag: CragTileFields,
): Promise<CragTileOutcome> {
  const sectors = await sectorsCol(db)
    .find({ cragId: crag._id }, { projection: { geo: 1 } })
    .toArray();
  const bounds = computeCragBounds({ sectors, markers: crag.markers, trails: crag.trails });
  const prepared = await syncOpenTopoTiles(storage, crag._id, bounds, crag.opentopoTilePack);
  if (!prepared) return 'skipped';
  if (!prepared.zip) return 'current';

  // Zip first, then metadata, so the metadata never names a zip that failed to
  // upload. If the metadata write below fails, the new zip sits under the old
  // metadata until the next run, which sees the zip size differ from
  // archiveBytes and rebuilds the pack.
  await publishOpenTopoPack(storage, crag._id, prepared.zip);
  // No version or updatedAt change, like routeStats: an editor with this crag
  // open gets no version conflict. The content hash covers the pack, so saved
  // offline copies still see the new tiles.
  const result = await cragsCol(db).updateOne(
    { _id: crag._id, source: 'explorer' },
    { $set: { opentopoTilePack: prepared.info } },
  );
  if (result.matchedCount === 0) {
    console.warn(
      `Crag "${crag._id}" was deleted or is no longer an explorer crag. Its new tile pack was not recorded.`,
    );
  }
  return 'built';
}

export interface TileSyncSummary {
  built: number;
  current: number;
  /** No coordinates, or an area too large for a pack. */
  skipped: number;
  /** Crag ids whose pack failed. */
  failed: string[];
  /** Crags left for the next run because OpenTopoMap stopped delivering tiles. */
  notTried: number;
}

/**
 * Builds or refreshes the OpenTopo tile pack of every explorer crag, published
 * or hidden, or of one crag when `cragId` is set. Extracted crags get their
 * pack from the pipeline extract instead. A failed crag does not stop the
 * others, unless OpenTopoMap delivered no tile for `MAX_UNAVAILABLE_IN_A_ROW`
 * crags in a row.
 */
export async function syncExplorerTilePacks(
  db: Db,
  storage: OpenTopoPackStorage,
  cragId?: string,
): Promise<TileSyncSummary> {
  const filter: Filter<CragDocument> = cragId
    ? { _id: cragId, source: 'explorer' }
    : { source: 'explorer' };
  const crags = await cragsCol(db)
    .find(filter, { projection: { markers: 1, trails: 1, opentopoTilePack: 1 } })
    .sort({ _id: 1 })
    .toArray();
  if (cragId && crags.length === 0) {
    throw new Error(`Crag "${cragId}" was not found, or it is not an explorer crag`);
  }

  const summary: TileSyncSummary = { built: 0, current: 0, skipped: 0, failed: [], notTried: 0 };
  // A tile that arrived proves OpenTopoMap answers, in a built pack or in one
  // that failed on a single tile. A current or skipped crag downloads no
  // tiles, so it leaves the count as it is.
  let unavailableInARow = 0;
  for (const [index, crag] of crags.entries()) {
    if (unavailableInARow >= MAX_UNAVAILABLE_IN_A_ROW) {
      summary.notTried = crags.length - index;
      console.error(
        `OpenTopoMap did not deliver tiles for ${unavailableInARow} crags in a row. Stopped before the other ${summary.notTried} crags. The next run tries them.`,
      );
      break;
    }
    try {
      const outcome = await syncCragTilePack(db, storage, crag);
      summary[outcome]++;
      if (outcome === 'built') unavailableInARow = 0;
    } catch (error) {
      console.error(`OpenTopo tile pack failed for crag "${crag._id}":`, error);
      summary.failed.push(crag._id);
      if (error instanceof OpenTopoUnavailableError) {
        unavailableInARow = error.tilesDelivered > 0 ? 0 : unavailableInARow + 1;
      }
    }
  }
  return summary;
}
