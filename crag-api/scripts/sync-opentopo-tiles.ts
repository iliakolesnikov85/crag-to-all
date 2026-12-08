import { parseArgs } from 'node:util';
import { validateCragId } from '@crag-to-all/shared-crag';
import {
  applyFirebaseEnv,
  connectMongo,
  getFirebaseStorage,
  initializeFirebase,
  readCloudConfig,
  type CloudConfig,
} from '@crag-to-all/shared-firebase';
import { syncExplorerTilePacks, type TileSyncSummary } from '../src/jobs/opentopoTiles';

const USAGE = `Usage (from crag-api):
  npm run sync-tiles [-- --crag <id>]

Builds the OpenTopo tile pack of every explorer crag, or of one crag.
Set MONGODB_URI and MONGODB_DB, and FIREBASE_SERVICE_ACCOUNT_KEY or
FIREBASE_SERVICE_ACCOUNT_KEY_PATH. FIREBASE_USE_EMULATOR=true uses the
Storage emulator.`;

function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** The crag to sync (undefined for all), or a message saying what is wrong. */
function readCragArg(argv: readonly string[]): { cragId?: string } | string {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options: { crag: { type: 'string' } } });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  const { crag } = parsed.values;
  if (crag === undefined) return {};
  const check = validateCragId(crag);
  if (!check.ok) return `--crag: ${check.error}`;
  return { cragId: check.value };
}

function formatSummary(summary: TileSyncSummary): string {
  return `${summary.built} built, ${summary.current} up to date, ${summary.skipped} skipped, ${summary.failed.length} failed, ${summary.notTried} not tried`;
}

async function main(): Promise<void> {
  const request = readCragArg(process.argv.slice(2));
  if (typeof request === 'string') {
    fail(`${request}\n\n${USAGE}`);
    return;
  }
  if (!envValue('MONGODB_URI')) {
    fail('Set MONGODB_URI to the MongoDB connection string. This script does not fall back to localhost.');
    return;
  }
  if (!envValue('MONGODB_DB')) {
    fail('Set MONGODB_DB to the database name.');
    return;
  }

  let config: CloudConfig;
  try {
    config = readCloudConfig({ firebaseUseEmulator: false });
    applyFirebaseEnv(config.firebase);
    initializeFirebase(config.firebase.useEmulator);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fail(`Stopped because the MongoDB or Firebase settings are invalid: ${reason}`);
    return;
  }
  const { firebase, mongo } = config;
  console.log(
    `Storage bucket ${firebase.storageBucket} (${firebase.useEmulator ? 'emulator' : 'production'}).`,
  );
  console.log(`MongoDB database "${mongo.db}".`);

  let client;
  try {
    client = await connectMongo(mongo);
  } catch {
    // connectMongo has already logged the reason, without the password.
    fail('Stopped because MongoDB did not connect.');
    return;
  }
  try {
    const summary = await syncExplorerTilePacks(client.db(mongo.db), getFirebaseStorage(), request.cragId);
    console.log(`OpenTopo tile packs: ${formatSummary(summary)}.`);
    if (summary.failed.length > 0) {
      fail(`Tile packs failed for: ${summary.failed.join(', ')}.`);
    }
  } catch (error) {
    fail(`OpenTopo tile sync failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try {
      await client.close();
    } catch (error) {
      console.error('Failed to close MongoDB:', error);
    }
  }
}

main().catch((error: unknown) => {
  console.error('OpenTopo tile sync stopped unexpectedly:', error);
  process.exitCode = 1;
});
