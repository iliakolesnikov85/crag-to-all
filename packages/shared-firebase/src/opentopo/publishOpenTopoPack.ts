import { cragStoragePath, opentopoPackPath } from '@crag-to-all/shared-crag';
import { errorMessage } from '../util/errorMessage';
import type { OpenTopoPackStorage } from './packStorage';

/**
 * Writes the live OpenTopo zip, then deletes any other file left under the
 * crag's tile folder. Throws only when the upload fails. A failed cleanup is
 * logged: the new zip is already live, so the caller must still save its
 * metadata. The next publish tries the cleanup again.
 */
export async function publishOpenTopoPack(
  storage: Pick<OpenTopoPackStorage, 'deleteFile' | 'listFiles' | 'uploadFile'>,
  cragId: string,
  zip: Buffer,
): Promise<void> {
  const packPath = opentopoPackPath(cragId);
  await storage.uploadFile(packPath, zip, 'application/zip');

  const prefix = `${cragStoragePath(cragId, 'tiles', 'opentopo')}/`;
  try {
    const existingFiles = await storage.listFiles(prefix);
    for (const rel of existingFiles) {
      if (`${prefix}${rel}` === packPath) continue;
      await storage.deleteFile(`${prefix}${rel}`, { ignoreNotFound: true });
    }
  } catch (error) {
    console.warn(`Could not delete old OpenTopo tile files for ${cragId}:`, errorMessage(error));
  }
}
