import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { addSector, deleteSector, patchSector, replaceSector, requireWritableCrag } from '../../store';
import type { IdTokenVerifier } from '../../types';
import { asyncHandler } from '../errors';
import { bearerAuth, requireCragAccess } from '../middleware';
import { parseCragId, parseReplaceSector, parseSectorId, parseSectorPatch, parseSectorWrite } from '../validate';

/** Sector add, replace, patch, and delete on a crag the caller may change. */
export function sectorRoutes(db: Db, auth: IdTokenVerifier | undefined): Router {
  const authenticate = bearerAuth(auth, false);
  const writableCrag = requireCragAccess(db, requireWritableCrag);
  const router = Router();

  router.post(
    '/api/crags/:cragId/sectors',
    authenticate,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const created = await addSector(db, cragId, parseSectorWrite(req.body));
      res.status(201).location(`/api/crags/${cragId}/sectors/${created.id}`).json(created);
    }),
  );

  router.put(
    '/api/crags/:cragId/sectors/:sectorId',
    authenticate,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const sectorId = parseSectorId(req.params.sectorId);
      const { version, sector } = parseReplaceSector(req.body);
      res.json(await replaceSector(db, cragId, sectorId, version, sector));
    }),
  );

  router.patch(
    '/api/crags/:cragId/sectors/:sectorId',
    authenticate,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const sectorId = parseSectorId(req.params.sectorId);
      const patch = parseSectorPatch(req.body);
      res.json(await patchSector(db, cragId, sectorId, patch.version, patch));
    }),
  );

  router.delete(
    '/api/crags/:cragId/sectors/:sectorId',
    authenticate,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const sectorId = parseSectorId(req.params.sectorId);
      await deleteSector(db, cragId, sectorId);
      res.status(204).send();
    }),
  );

  return router;
}
