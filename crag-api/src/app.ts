import { cragGalleryImagePath, cragGalleryThumbPath, generateGPX } from '@crag-to-all/shared-crag';
import cors from 'cors';
import express, { type Express, type Request, type RequestHandler } from 'express';
import type { Db } from '@crag-to-all/shared-firebase';
import { attachAccountProfiles, lookupVerifiedAccount } from './accounts';
import { cragContentHash } from './contentHash';
import { processGalleryImage } from './galleryImages';
import { asyncHandler, errorHandler, forbidden, readOnly, storageFailed, storageUnavailable, unauthorized } from './http';
import {
  cragImageStoragePath,
  imageUploadMiddleware,
  parseUploadedImage,
  readUploadedImage,
} from './images';
import {
  addSector,
  createCrag,
  deleteCrag,
  deleteMember,
  deleteSector,
  getAssembledCrag,
  listCallerMemberships,
  listCrags,
  listMembers,
  loadCrag,
  patchCrag,
  patchSector,
  replaceSector,
  requireManagedCrag,
  requireMemberManager,
  requireWritableCrag,
  upsertMember,
} from './store';
import type {
  AuthCaller,
  AuthDirectory,
  CragContentPatchInput,
  CragDocument,
  GalleryImageUploadResponse,
  IdTokenVerifier,
  ImageStorage,
  ImageUploadResponse,
} from './types';
import { parseAccountEmail, parseCragContentPatch, parseCragId, parseCragSettingsPatch, parseCreateCrag, parseMemberRole, parseMemberUserId, parseReplaceSector, parseSectorPatch, parseSectorId, parseSectorWrite } from './validate';

/** Content patch fields the app may send for an extracted crag. */
const EXTRACTED_CRAG_PATCH_FIELDS: ReadonlySet<string> = new Set(['version', 'images']);

function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, extra] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token || extra !== undefined) {
    return null;
  }
  return token;
}

function loadedCrag(req: Request): CragDocument {
  if (!req.writableCrag) {
    throw unauthorized();
  }
  return req.writableCrag;
}

function loadedCaller(req: Request): AuthCaller {
  if (!req.caller) {
    throw unauthorized();
  }
  return req.caller;
}

/**
 * Sets `req.caller` from a bearer token.
 * When `allowAnonymous` is true, a missing Authorization header continues with no caller.
 */
function bearerAuth(auth: IdTokenVerifier | undefined, allowAnonymous: boolean): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const header = req.get('authorization');
    if (allowAnonymous && header === undefined) {
      next();
      return;
    }
    const token = readBearerToken(header);
    if (!token) {
      throw unauthorized();
    }
    if (!auth) {
      console.error('Rejected a request because no ID token verifier is configured');
      throw unauthorized();
    }
    try {
      req.caller = await auth.verifyIdToken(token);
    } catch (error) {
      console.error('Rejected a request because the ID token could not be verified:', error);
      throw unauthorized();
    }
    next();
  });
}

/** Sets `req.writableCrag` once `requireCrag` allows this caller. */
function requireCragAccess(
  db: Db,
  requireCrag: (db: Db, cragId: string, caller: AuthCaller) => Promise<CragDocument>,
): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const caller = loadedCaller(req);
    const cragId = parseCragId(req.params.cragId);
    req.writableCrag = await requireCrag(db, cragId, caller);
    next();
  });
}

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

/** Creating a crag is superadmin-only. An owner or admin of another crag is not enough. */
function requireSuperadmin(): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    if (!loadedCaller(req).superadmin) {
      throw forbidden();
    }
    next();
  });
}

export interface AppOptions {
  storage?: ImageStorage;
  auth?: IdTokenVerifier;
  accounts?: AuthDirectory;
}

export function createApp(db: Db, options: AppOptions = {}): Express {
  const authenticate = bearerAuth(options.auth, false);
  const readCaller = bearerAuth(options.auth, true);
  const writableCrag = requireCragAccess(db, requireWritableCrag);
  const managedCrag = requireCragAccess(db, requireManagedCrag);
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'crag-api' });
  });

  app.get(
    '/api/crags',
    readCaller,
    asyncHandler(async (req, res) => {
      res.json(await listCrags(db, req.caller ?? null));
    }),
  );

  app.get(
    '/api/crags/:cragId',
    readCaller,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const crag = await getAssembledCrag(db, cragId, req.caller ?? null);
      res.json({ ...crag, contentHash: cragContentHash(crag) });
    }),
  );

  app.get(
    '/api/crags/:cragId/content-hash',
    readCaller,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const crag = await getAssembledCrag(db, cragId, req.caller ?? null);
      res.json({ contentHash: cragContentHash(crag) });
    }),
  );

  app.get(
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

  app.post(
    '/api/crags',
    authenticate,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      const created = await createCrag(db, parseCreateCrag(req.body));
      res.status(201).location(`/api/crags/${created.id}`).json(created);
    }),
  );

  /** Description, trails, markers, and gallery `images`. An extracted crag accepts `images` only. */
  app.patch(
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
  app.patch(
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

  app.delete(
    '/api/crags/:cragId',
    authenticate,
    requireSuperadmin(),
    asyncHandler(async (req, res) => {
      await deleteCrag(db, parseCragId(req.params.cragId));
      res.status(204).send();
    }),
  );

  app.get(
    '/api/me/memberships',
    authenticate,
    asyncHandler(async (req, res) => {
      res.json({ memberships: await listCallerMemberships(db, loadedCaller(req)) });
    }),
  );

  app.get(
    '/api/crags/:cragId/accounts',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      await requireMemberManager(db, cragId, loadedCaller(req));
      const email = parseAccountEmail(req.query.email);
      res.json(await lookupVerifiedAccount(options.accounts, email));
    }),
  );

  app.get(
    '/api/crags/:cragId/members',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const members = await listMembers(db, cragId, loadedCaller(req));
      res.json(await attachAccountProfiles(members, options.accounts));
    }),
  );

  app.put(
    '/api/crags/:cragId/members/:userId',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const userId = parseMemberUserId(req.params.userId);
      const role = parseMemberRole(req.body);
      res.json(await upsertMember(db, cragId, userId, role, loadedCaller(req)));
    }),
  );

  app.delete(
    '/api/crags/:cragId/members/:userId',
    authenticate,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const userId = parseMemberUserId(req.params.userId);
      await deleteMember(db, cragId, userId, loadedCaller(req));
      res.status(204).send();
    }),
  );

  app.post(
    '/api/crags/:cragId/images',
    authenticate,
    writableCrag,
    imageUploadMiddleware,
    asyncHandler(async (req, res) => {
      const cragId = loadedCrag(req)._id;
      const uploaded = parseUploadedImage(req.file);
      if (!options.storage) {
        throw storageUnavailable();
      }
      const storagePath = cragImageStoragePath(cragId, uploaded.imageFile);
      try {
        await options.storage.uploadImage(storagePath, uploaded.buffer);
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
  app.post(
    '/api/crags/:cragId/gallery',
    authenticate,
    managedCrag,
    imageUploadMiddleware,
    asyncHandler(async (req, res) => {
      const cragId = loadedCrag(req)._id;
      const { buffer } = readUploadedImage(req.file);
      if (!options.storage) {
        throw storageUnavailable();
      }
      const storage = options.storage;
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

  app.post(
    '/api/crags/:cragId/sectors',
    authenticate,
    writableCrag,
    asyncHandler(async (req, res) => {
      const cragId = parseCragId(req.params.cragId);
      const created = await addSector(db, cragId, parseSectorWrite(req.body));
      res.status(201).location(`/api/crags/${cragId}/sectors/${created.id}`).json(created);
    }),
  );

  app.put(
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

  app.patch(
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

  app.delete(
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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });
  app.use(errorHandler);
  return app;
}
