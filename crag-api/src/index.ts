import { applyFirebaseEnv, connectMongo, initializeFirebase } from '@crag-to-all/shared-firebase';
import { createApp } from './http/app';
import { createFirebaseAuthDirectory, createFirebaseIdTokenVerifier } from './firebase/auth';
import { getConfig } from './config';
import { createFirebaseImageStorage } from './firebase/storage';
import { logError, logInfo } from './log/logger';
import { ensureIndexes } from './store';

/** Logs it for Error Reporting, then stops as Node would: an unknown state is not safe to serve from. */
function stopOnUnhandled(message: string, error: unknown): void {
  logError(message, {}, error);
  process.exit(1);
}

async function main(): Promise<void> {
  const config = getConfig();
  applyFirebaseEnv(config.firebase);
  initializeFirebase(config.firebase.useEmulator);

  let client;
  try {
    client = await connectMongo(config.mongo);
  } catch (error) {
    logError('crag-api is stopping because MongoDB did not connect', {}, error);
    process.exitCode = 1;
    return;
  }

  const db = client.db(config.mongo.db);
  await ensureIndexes(db);

  const app = createApp(db, {
    storage: createFirebaseImageStorage(),
    auth: createFirebaseIdTokenVerifier(),
    accounts: createFirebaseAuthDirectory(),
  });
  const server = app.listen(config.port, () => {
    logInfo(`crag-api listening on http://localhost:${config.port}`, { port: config.port });
    if (config.firebase.useEmulator) {
      logInfo(`Image uploads use Storage emulator at ${config.firebase.storageEmulatorHost}`);
      logInfo(`ID tokens are verified by the Auth emulator at ${config.firebase.authEmulatorHost}`);
    }
  });

  const shutdown = async (signal: string) => {
    logInfo(`Received ${signal}, shutting down`);
    server.close();
    try {
      await client.close();
    } catch (error) {
      logError('Failed to close the MongoDB client', {}, error);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

process.on('unhandledRejection', (reason) => {
  stopOnUnhandled('crag-api is stopping after an unhandled promise rejection', reason);
});
process.on('uncaughtException', (error) => {
  stopOnUnhandled('crag-api is stopping after an uncaught exception', error);
});

void main();
