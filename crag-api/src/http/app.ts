import cors from 'cors';
import express, { type Express } from 'express';
import type { Db } from '@crag-to-all/shared-firebase';
import type { AuthDirectory, IdTokenVerifier, ImageStorage } from '../types';
import { errorHandler } from './errors';
import { cragRoutes } from './routes/crags';
import { imageRoutes } from './routes/images';
import { memberRoutes } from './routes/members';
import { sectorRoutes } from './routes/sectors';

export interface AppOptions {
  storage?: ImageStorage;
  auth?: IdTokenVerifier;
  accounts?: AuthDirectory;
}

export function createApp(db: Db, options: AppOptions = {}): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'crag-api' });
  });

  // Each router puts its guards on its own routes, never router-wide, so a
  // request passes through the routers that do not match it untouched.
  app.use(cragRoutes(db, options.auth));
  app.use(memberRoutes(db, options.auth, options.accounts));
  app.use(imageRoutes(db, options.auth, options.storage));
  app.use(sectorRoutes(db, options.auth));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });
  app.use(errorHandler);
  return app;
}
