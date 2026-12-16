import { createHash } from 'node:crypto';
import { cragGuidePdfPath } from '@crag-to-all/shared-crag';
import type { FirebaseStorageService } from '../storage';
import type { CragGuide } from './guideData';
import { loadGuideImages } from './guideImages';
import { printPdf, type PrintPdf } from './printPdf';
import { renderGuideHtml } from './renderGuideHtml';

/** Custom metadata key on the stored PDF: the checksum it was built from. */
const CHECKSUM_KEY = 'guide-sha256';

/** `JSON.stringify` replacer that writes object keys in sorted order. */
function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** SHA-256 of the layout version and everything the guide prints. */
function guideChecksum(guide: CragGuide): string {
  const content = { layout: GUIDE_PDF_LAYOUT_VERSION, guide };
  return createHash('sha256').update(JSON.stringify(content, sortKeys)).digest('hex');
}

/**
 * Bump when the PDF views or styles change, so every stored guide is built
 * again on the next run.
 */
export const GUIDE_PDF_LAYOUT_VERSION = 1;

export type GuidePdfStorage = Pick<FirebaseStorageService, 'downloadFile' | 'getFileCustomMetadata' | 'uploadFile'>;

/** `built`: a new PDF was uploaded. `current`: the stored one already matches. */
export type GuidePdfResult = 'built' | 'current';

/**
 * Builds the crag's PDF guide and uploads it to `crags/<id>/<id>-guide.pdf`,
 * unless the stored PDF was built from the same content and layout. Rejects
 * without uploading when a photo cannot be downloaded or printing fails.
 */
export async function syncGuidePdf(
  storage: GuidePdfStorage,
  guide: CragGuide,
  print: PrintPdf = printPdf,
): Promise<GuidePdfResult> {
  const pdfPath = cragGuidePdfPath(guide.cragId);
  const checksum = guideChecksum(guide);
  const stored = await storage.getFileCustomMetadata(pdfPath);
  if (stored?.[CHECKSUM_KEY] === checksum) return 'current';

  const images = await loadGuideImages(storage, guide);
  const pdf = await print(renderGuideHtml(guide, images));
  await storage.uploadFile(pdfPath, Buffer.from(pdf), 'application/pdf', { [CHECKSUM_KEY]: checksum });
  return 'built';
}
