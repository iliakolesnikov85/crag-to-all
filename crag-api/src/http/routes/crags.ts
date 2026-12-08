import { generateGPX } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import {
  createCrag,
  deleteCrag,
  getAssembledCrag,
  listCrags,
  loadCrag,
  patchCrag,
  requireManagedCrag,
} from '../../store';
import { cragContentHash } from '../../store/contentHash';
import type { CragContentPatchInput, CragDocument, IdTokenVerifier } from '../../types';
import { asyncHandler, readOnly } from '../errors';
import { bearerAuth, loadedCrag, requireCragAccess, requireSuperadmin } from '../middleware';
import { parseCragContentPatch, parseCragId, parseCragSettingsPatch, parseCreateCrag } from '../validate';

/** Content patch fields the app may send for an extracted crag. */
const EXTRACTED_CRAG_PATCH_FIELDS: ReadonlySet<string> = new Set(['version', 'images']);

/** The extract owns an extracted crag's content, so the app may change only its gallery. */
function assertContentPatchAllowed(crag: CragDocument, patch: CragContentPatchInput): void {
  if (crag.source !== 'external') return;
  const touchesExtractedContent = Object.entries(patch).some(
    ([field, value]) => value !== undefined && !EXTRACTED_CRAG_PATCH_FIELDS.has(field),
  );
  if (touchesExtractedContent) {
    throw readOnly('An extracted crag is read-only');
  }
}

/** Catalog, crag reads, GPX, and crag create, patch, settings, and delete. */
export function cragRoutes(db: Db, auth: IdTokenVerifier | undefined): Router {
  const authenticate = bearerAuth(auth, false);
  const readCaller = bearerAuth(auth, true);
  const managedCrag = requireCragAccess(db, requireManagedCrag);
  const router = Router();

  router.get(
    '/api/crags',
    readCaller,
    asyncHandler(async (req, res) => {
      res.json(await listCrags(db, req.caller ?? null));
    }),
  );

  router.get(
    '/api/crags/:cragId',
    readCaller,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const crag = await getAssembledCrag(db, cragId, req.caller ?? null);
      res.json({ ...crag, contentHash: cragContentHash(crag) });
    }),
  );

  router.get(
    '/api/crags/:cragId/content-hash',
    readCaller,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const crag = await getAssembledCrag(db, cragId, req.caller ?? null);
      res.json({ contentHash: cragContentHash(crag) });
    }),
  );

  router.get(
    '/api/crags/:cragId/gpx',
    readCaller,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const crag = await getAssembledCrag(db, cragId, req.caller ?? null);
      const xml = generateGPX(
        crag.sectors,
        crag.trails ?? [],
        crag.markers ?? [],
        crag.name,
      );
      res.setHeader('Content-Type', 'application/gpx+xml; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${cragId}-sectors.gpx"`,
      );
      res.send(xml);
    }),
  );

  router.post(
    '/api/crags',
    authenticate,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const created = await createCrag(db, parseCreateCrag(req.body));
      res.status(201).location(`/api/crags/${created.id}`).json(created);
    }),
  );

  /** Description, trails, markers, and gallery `images`. An extracted crag accepts `images` only. */
  router.patch(
    '/api/crags/:cragId',
    authenticate,
    managedCrag,
    asyncHandler(async (req, res) => {
      const patch = parseCragContentPatch(req.body);
      const crag = loadedCrag(req);
      assertContentPatchAllowed(crag, patch);
      res.json(await patchCrag(db, crag, patch));
    }),
  );

  /** Name, published, and country. A superadmin may publish an extracted crag and set its country, but not rename it. */
  router.patch(
    '/api/crags/:cragId/settings',
    authenticate,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const patch = parseCragSettingsPatch(req.body);
      const crag = await loadCrag(db, parseCragId(req.params.cragId));
      if (patch.name !== undefined && crag.source === 'external') {
        throw readOnly('An extracted crag is read-only');
      }
      res.json(await patchCrag(db, crag, patch));
    }),
  );

  router.delete(
    '/api/crags/:cragId',
    authenticate,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      await deleteCrag(db, parseCragId(req.params.cragId));
      res.status(204).send();
    }),
  );

  return router;
}
