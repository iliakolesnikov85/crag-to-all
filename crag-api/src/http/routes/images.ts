import {
  cragGalleryImagePath,
  cragGalleryThumbPath,
  cragTopoImagePath,
  cragTopoThumbPath,
} from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
import { processGalleryImage } from '../../images/galleryImages';
import {
  imageUploadMiddleware,
  processTopoImage,
  readUploadedImage,
} from '../../images/topoImages';
import { logError } from '../../log/logger';
import { requireManagedCrag, requireWritableCrag } from '../../store';
import type {
  GalleryImageUploadResponse,
  IdTokenVerifier,
  ImageStorage,
  ImageUploadResponse,
} from '../../types';
import { asyncHandler, storageFailed, storageUnavailable } from '../errors';
import { bearerAuth, loadedCrag, requireCragAccess, requireNotBlocked } from '../middleware';

/** Topo image and gallery photo uploads to Storage. */
export function imageRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  storage: ImageStorage | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
  const writableCrag = requireCragAccess(db, requireWritableCrag);
  const managedCrag = requireCragAccess(db, requireManagedCrag);
  const router = Router();

  // Stores a topo, as WebP unless that would not help, and its thumbnail.
  // Adding it to a sector is a separate write of the sector's `images`.
  router.post(
    '/api/crags/:cragId/images',
    authenticate,
    notBlocked,
    writableCrag,
    imageUploadMiddleware,
    asyncHandler(async (req, res) => {
      const cragId = loadedCrag(req)._id;
      const upload = readUploadedImage(req.file);
      if (!storage) {
        throw storageUnavailable();
      }
      const { imageFile, full, thumb, converted } = await processTopoImage(upload);
      const storagePath = cragTopoImagePath(cragId, imageFile);
      try {
        await Promise.all([
          storage.uploadImage(storagePath, full),
          storage.uploadImage(cragTopoThumbPath(cragId, imageFile), thumb),
        ]);
      } catch (error) {
        logError('Failed to upload a topo image', { cragId, storagePath }, error);
        throw storageFailed();
      }
      await recordAudit(db, req, res, {
        action: 'image.upload',
        cragId,
        target: { type: 'image', id: imageFile },
        meta: {
          storagePath,
          converted,
          uploadedBytes: upload.buffer.length,
          fullBytes: full.length,
          thumbBytes: thumb.length,
        },
      });
      const body: ImageUploadResponse = { imageFile, storagePath };
      res.status(201).json(body);
    }),
  );

  // Stores a gallery photo and its thumbnail. Saving it to the crag is a
  // separate PATCH of `images`. Extracted crags have galleries too.
  router.post(
    '/api/crags/:cragId/gallery',
    authenticate,
    notBlocked,
    managedCrag,
    imageUploadMiddleware,
    asyncHandler(async (req, res) => {
      const cragId = loadedCrag(req)._id;
      const { buffer } = readUploadedImage(req.file);
      if (!storage) {
        throw storageUnavailable();
      }
      const { imageFile, full, thumb } = await processGalleryImage(buffer);
      try {
        await Promise.all([
          storage.uploadImage(cragGalleryImagePath(cragId, imageFile), full),
          storage.uploadImage(cragGalleryThumbPath(cragId, imageFile), thumb),
        ]);
      } catch (error) {
        logError('Failed to upload a gallery photo', { cragId, imageFile }, error);
        throw storageFailed();
      }
      await recordAudit(db, req, res, {
        action: 'gallery.upload',
        cragId,
        target: { type: 'image', id: imageFile },
        meta: { uploadedBytes: buffer.length, fullBytes: full.length, thumbBytes: thumb.length },
      });
      const body: GalleryImageUploadResponse = { imageFile };
      res.status(201).json(body);
    }),
  );

  return router;
}
