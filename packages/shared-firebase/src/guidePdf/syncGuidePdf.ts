import { cragGuidePdfPath } from '@crag-to-all/shared-crag';
import type { FirebaseStorageService } from '../firebase/storage';
import { guideChecksum } from './guideChecksum';
import type { CragGuide } from './guideData';
import { loadGuideImages } from './guideImages';
import { printPdf, type PrintPdf } from './printPdf';
import { renderGuideHtml } from './renderGuideHtml';

/** Custom metadata key on the stored PDF: the checksum it was built from. */
const CHECKSUM_KEY = 'guide-sha256';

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
