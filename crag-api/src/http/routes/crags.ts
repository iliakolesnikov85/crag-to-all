import { generateGPX } from '@crag-to-all/shared-crag';
import type { CragDocument, Db } from '@crag-to-all/shared-firebase';
import { Router } from 'express';
import { recordAudit } from '../../audit/record';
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
import { toCragResponse } from '../../store/convertors';
import type { CragContentPatchInput, IdTokenVerifier } from '../../types';
import { asyncHandler, readOnly } from '../errors';
import { bearerAuth, loadedCrag, requireCragAccess, requireNotBlocked, requireSuperadmin } from '../middleware';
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
  const notBlocked = requireNotBlocked(db);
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
      const crag = await getAssembledCrag(db, cragId, req.caller ?? null, { ascentCounts: true });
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
    notBlocked,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const created = await createCrag(db, parseCreateCrag(req.body));
      await recordAudit(db, req, res, {
        action: 'crag.create',
        cragId: created.id,
        target: { type: 'crag', id: created.id, label: created.cragName },
        after: created,
      });
      res.status(201).location(`/api/crags/${created.id}`).json(created);
    }),
  );

  /** Description, trails, markers, and gallery `images`. An extracted crag accepts `images` only. */
  router.patch(
    '/api/crags/:cragId',
    authenticate,
    notBlocked,
    managedCrag,
    asyncHandler(async (req, res) => {
      const patch = parseCragContentPatch(req.body);
      const crag = loadedCrag(req);
      assertContentPatchAllowed(crag, patch);
      const updated = await patchCrag(db, crag, patch);
      await recordAudit(db, req, res, {
        action: 'crag.update',
        cragId: crag._id,
        target: { type: 'crag', id: crag._id, label: updated.cragName },
        before: toCragResponse(crag),
        after: updated,
      });
      res.json(updated);
    }),
  );

  /** Name, published, and country. A superadmin may publish an extracted crag and set its country, but not rename it. */
  router.patch(
    '/api/crags/:cragId/settings',
    authenticate,
    notBlocked,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const patch = parseCragSettingsPatch(req.body);
      const crag = await loadCrag(db, parseCragId(req.params.cragId));
      if (patch.name !== undefined && crag.source === 'external') {
        throw readOnly('An extracted crag is read-only');
      }
      const updated = await patchCrag(db, crag, patch);
      await recordAudit(db, req, res, {
        action: 'crag.settings',
        cragId: crag._id,
        target: { type: 'crag', id: crag._id, label: updated.cragName },
        before: toCragResponse(crag),
        after: updated,
      });
      res.json(updated);
    }),
  );

  router.delete(
    '/api/crags/:cragId',
    authenticate,
    notBlocked,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const { crag, members } = await deleteCrag(db, parseCragId(req.params.cragId));
      await recordAudit(db, req, res, {
        action: 'crag.delete',
        cragId: crag._id,
        target: { type: 'crag', id: crag._id, label: crag.name },
        before: {
          ...toCragResponse(crag),
          // The API leaves it out, but it names the upstream crag an extracted crag came from.
          ...(crag.externalId ? { externalId: crag.externalId } : {}),
          members: members.map(({ userId, role }) => ({ userId, role })),
        },
      });
      res.status(204).send();
    }),
  );

  return router;
}
