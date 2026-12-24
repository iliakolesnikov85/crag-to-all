import cors from 'cors';
import express, { type Express } from 'express';
import type { Db } from '@crag-to-all/shared-firebase';
import { logError } from '../log/logger';
import type { AuthDirectory, IdTokenVerifier, ImageStorage } from '../types';
import { asyncHandler, errorHandler, HttpError } from './errors';
import { REQUEST_ID_HEADER, requestLog } from './requestLog';
import { ascentRoutes } from './routes/ascents';
import { auditRoutes } from './routes/audit';
import { clientErrorRoutes, type ClientErrorRouteOptions } from './routes/clientErrors';
import { cragRoutes } from './routes/crags';
import { imageRoutes } from './routes/images';
import { memberRoutes } from './routes/members';
import { moderationRoutes } from './routes/moderation';
import { profileRoutes } from './routes/profile';
import { routeCommentRoutes } from './routes/routeComments';
import { routeFeedRoutes } from './routes/routeFeed';
import { sectorRoutes } from './routes/sectors';
import { createWriteQuota, type WriteQuotaOptions } from './writeQuota';

export interface AppOptions {
  storage?: ImageStorage;
  auth?: IdTokenVerifier;
  accounts?: AuthDirectory;
  clientErrors?: ClientErrorRouteOptions;
  writeQuotas?: WriteQuotaOptions;
}

export function createApp(db: Db, options: AppOptions = {}): Express {
  const app = express();
  // First, so every later line of a request carries its request id.
  app.use(requestLog());
  app.use(cors({ exposedHeaders: [REQUEST_ID_HEADER] }));
  // Before the app-wide parser, which allows far larger bodies.
  app.use(clientErrorRoutes(options.auth, options.clientErrors));
  app.use(express.json({ limit: '2mb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'crag-api' });
  });

  // For the uptime check: the instance is up and reaches MongoDB.
  app.get('/api/health', asyncHandler(async (_req, res) => {
    try {
      await db.command({ ping: 1 });
    } catch (error) {
      logError('Health check could not reach MongoDB', {}, error);
      // The uptime check reads this body, so it keeps its own shape instead of going through errorHandler.
      res.locals.errorCode = 'unavailable';
      res.status(503).json({ status: 'unavailable' });
      return;
    }
    res.json({ status: 'ok' });
  }));

  // Each router puts its guards on its own routes, never router-wide, so a
  // request passes through the routers that do not match it untouched.
  app.use(cragRoutes(db, options.auth));
  app.use(memberRoutes(db, options.auth, options.accounts));
  app.use(imageRoutes(db, options.auth, options.storage));
  app.use(sectorRoutes(db, options.auth));
  app.use(auditRoutes(db, options.auth, options.accounts));
  const quota = createWriteQuota(db, options.writeQuotas);
  app.use(ascentRoutes(db, options.auth, quota));
  app.use(routeCommentRoutes(db, options.auth, quota));
  app.use(routeFeedRoutes(db, options.auth));
  app.use(profileRoutes(db, options.auth, options.accounts, quota));
  app.use(moderationRoutes(db, options.auth, options.accounts));

  app.use('/api', (_req, _res, next) => {
    next(new HttpError(404, { error: 'not_found' }));
  });
  app.use(errorHandler);
  return app;
}
