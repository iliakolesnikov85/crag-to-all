import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
import { addSector, deleteSector, patchSector, replaceSector, requireWritableCrag } from '../../store';
import type { IdTokenVerifier } from '../../types';
import { asyncHandler } from '../errors';
import { bearerAuth, requireCragAccess, requireNotBlocked } from '../middleware';
import {
  parseCragId,
  parseReplaceSector,
  parseSectorDeleteVersion,
  parseSectorId,
  parseSectorPatch,
  parseSectorWrite,
} from '../validate';

/** Sector add, replace, patch, and delete on a crag the caller may change. */
export function sectorRoutes(db: Db, auth: IdTokenVerifier | undefined): Router {
  const authenticate = bearerAuth(auth, false);
  const notBlocked = requireNotBlocked(db);
  const writableCrag = requireCragAccess(db, requireWritableCrag);
  const router = Router();

  router.post(
    '/api/crags/:cragId/sectors',
    authenticate,
    notBlocked,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const created = await addSector(db, cragId, parseSectorWrite(req.body));
      await recordAudit(db, req, res, {
        action: 'sector.create',
        cragId,
        target: { type: 'sector', id: created.id, label: created.name },
        after: created,
      });
      res.status(201).location(`/api/crags/${cragId}/sectors/${created.id}`).json(created);
    }),
  );

  router.put(
    '/api/crags/:cragId/sectors/:sectorId',
    authenticate,
    notBlocked,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const sectorId = parseSectorId(req.params.sectorId);
      const { version, sector } = parseReplaceSector(req.body);
      const { before, after } = await replaceSector(db, cragId, sectorId, version, sector);
      await recordAudit(db, req, res, {
        action: 'sector.replace',
        cragId,
        target: { type: 'sector', id: sectorId, label: after.name },
        before,
        after,
      });
      res.json(after);
    }),
  );

  router.patch(
    '/api/crags/:cragId/sectors/:sectorId',
    authenticate,
    notBlocked,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const sectorId = parseSectorId(req.params.sectorId);
      const patch = parseSectorPatch(req.body);
      const { before, after } = await patchSector(db, cragId, sectorId, patch.version, patch);
      await recordAudit(db, req, res, {
        action: 'sector.update',
        cragId,
        target: { type: 'sector', id: sectorId, label: after.name },
        before,
        after,
      });
      res.json(after);
    }),
  );

  router.delete(
    '/api/crags/:cragId/sectors/:sectorId',
    authenticate,
    notBlocked,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const sectorId = parseSectorId(req.params.sectorId);
      const version = parseSectorDeleteVersion(req.query);
      const deleted = await deleteSector(db, cragId, sectorId, version);
      await recordAudit(db, req, res, {
        action: 'sector.delete',
        cragId,
        target: { type: 'sector', id: sectorId, label: deleted.name },
        before: deleted,
      });
      res.status(204).send();
    }),
  );

  return router;
}
