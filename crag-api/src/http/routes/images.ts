import { cragGalleryImagePath, cragGalleryThumbPath } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { processGalleryImage } from '../../images/galleryImages';
import {
  cragImageStoragePath,
  imageUploadMiddleware,
  parseUploadedImage,
  readUploadedImage,
} from '../../images/topoImages';
import { requireManagedCrag, requireWritableCrag } from '../../store';
import type {
  GalleryImageUploadResponse,
  IdTokenVerifier,
  ImageStorage,
  ImageUploadResponse,
} from '../../types';
import { asyncHandler, storageFailed, storageUnavailable } from '../errors';
import { bearerAuth, loadedCrag, requireCragAccess } from '../middleware';

/** Topo image and gallery photo uploads to Storage. */
export function imageRoutes(
  db: Db,
  auth: IdTokenVerifier | undefined,
  storage: ImageStorage | undefined,
): Router {
  const authenticate = bearerAuth(auth, false);
  const writableCrag = requireCragAccess(db, requireWritableCrag);
  const managedCrag = requireCragAccess(db, requireManagedCrag);
  const router = Router();

  router.post(
    '/api/crags/:cragId/images',
    authenticate,
    writableCrag,
    imageUploadMiddleware,
    asyncHandler(async (req, res) => {
      const cragId = loadedCrag(req)._id;
      const uploaded = parseUploadedImage(req.file);
      if (!storage) {
        throw storageUnavailable();
      }
      const storagePath = cragImageStoragePath(cragId, uploaded.imageFile);
      try {
        await storage.uploadImage(storagePath, uploaded.buffer);
      } catch (error) {
        console.error(`Failed to upload image for crag ${cragId}:`, error);
        throw storageFailed();
      }
      const body: ImageUploadResponse = {
        imageFile: uploaded.imageFile,
        storagePath,
      };
      res.status(201).json(body);
    }),
  );

  // Stores a gallery photo and its thumbnail. Saving it to the crag is a
  // separate PATCH of `images`. Extracted crags have galleries too.
  router.post(
    '/api/crags/:cragId/gallery',
    authenticate,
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
        console.error(`Failed to upload gallery image for crag ${cragId}:`, error);
        throw storageFailed();
      }
      const body: GalleryImageUploadResponse = { imageFile };
      res.status(201).json(body);
    }),
  );

  return router;
}
