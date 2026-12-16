import type { Db, Filter } from '@crag-to-all/shared-firebase';
import {
  loadCragGuide,
  syncGuidePdf,
  type GuidePdfStorage,
  type PrintPdf,
} from '@crag-to-all/shared-firebase/pdf';
import { cragsCol } from '../store/collections';
import type { CragDocument } from '../types';

export interface GuidePdfSyncSummary {
  built: number;
  current: number;
  /** Crag ids whose guide failed. */
  failed: string[];
}

/**
 * Builds the PDF guide of every explorer crag, published or hidden, or of one
 * crag when `cragId` is set, unless its stored guide is still current.
 * Extracted crags get their guide from the pipeline extract instead. A failed
 * crag does not stop the others. `print` replaces Chrome in tests.
 */
export async function syncExplorerGuidePdfs(
  db: Db,
  storage: GuidePdfStorage,
  cragId?: string,
  print?: PrintPdf,
): Promise<GuidePdfSyncSummary> {
  const filter: Filter<CragDocument> = cragId
    ? { _id: cragId, source: 'explorer' }
    : { source: 'explorer' };
  const crags = await cragsCol(db).find(filter, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
  if (cragId && crags.length === 0) {
    throw new Error(`Crag "${cragId}" was not found, or it is not an explorer crag`);
  }

  const summary: GuidePdfSyncSummary = { built: 0, current: 0, failed: [] };
  for (const { _id: id } of crags) {
    try {
      const guide = await loadCragGuide(db, id);
      // Deleted since the list was read.
      if (!guide) continue;
      const result = await syncGuidePdf(storage, guide, print);
      summary[result]++;
      if (result === 'built') console.log(`Built the PDF guide of crag "${id}".`);
    } catch (error) {
      // The stack, not the whole error: a Storage error carries its HTTP response.
      console.error(`PDF guide failed for crag "${id}":`, error instanceof Error ? (error.stack ?? error.message) : error);
      summary.failed.push(id);
    }
  }
  return summary;
}
