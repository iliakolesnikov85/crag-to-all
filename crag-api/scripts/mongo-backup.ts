import { parseArgs } from 'node:util';
import { validateCragId } from '@crag-to-all/shared-crag';
import {
  applyFirebaseEnv,
  connectMongo,
  initializeFirebase,
  readCloudConfig,
  type CloudConfig,
  type Db,
} from '@crag-to-all/shared-firebase';
import {
  createBackup,
  decodeBackup,
  listBackups,
  parseBackupPath,
  pruneBackups,
  restoreAll,
  restoreCrag,
  summarizeRestore,
  type BackupCounts,
  type MongoBackup,
} from '../src/jobs/backup';
import { createFirebaseBackupStorage } from '../src/firebase/storage';
import type { BackupStorage } from '../src/types';

const USAGE = `Usage (from crag-api):
  npm run backup-mongo
  npm run list-backups
  npm run restore-crag -- --crag <id> --file backups/mongo/<stamp>.json.gz [--yes] [--allow-other-db]
  npm run restore-mongo -- --file backups/mongo/<stamp>.json.gz [--yes] [--allow-other-db]

Set MONGODB_URI and MONGODB_DB, and FIREBASE_SERVICE_ACCOUNT_KEY or
FIREBASE_SERVICE_ACCOUNT_KEY_PATH. FIREBASE_USE_EMULATOR=true uses the
Storage emulator. Without --yes, a restore only prints what it would change.
A restore refuses a backup taken from another database unless --allow-other-db
is given.`;

const COMMANDS = ['backup', 'list', 'restore-crag', 'restore-all'] as const;

/** No defaults, so an option is in the parsed values only when it was typed. */
const OPTIONS = {
  crag: { type: 'string' },
  file: { type: 'string' },
  yes: { type: 'boolean' },
  'allow-other-db': { type: 'boolean' },
} as const;

/** An option a command does not take is an error, never silently ignored. */
const OPTIONS_BY_COMMAND: Record<Command, readonly OptionName[]> = {
  backup: [],
  list: [],
  'restore-crag': ['crag', 'file', 'yes', 'allow-other-db'],
  'restore-all': ['file', 'yes', 'allow-other-db'],
};

type Command = (typeof COMMANDS)[number];

type OptionName = keyof typeof OPTIONS;

/** A restore of one crag when `cragId` is set, otherwise of the whole database. */
interface RestoreRequest {
  file: string;
  cragId?: string;
  yes: boolean;
  /** Restore a backup whose `db` differs from MONGODB_DB. */
  allowOtherDb: boolean;
}

type Request = { command: 'backup' | 'list' } | ({ command: 'restore' } & RestoreRequest);

function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function isCommand(value: string | undefined): value is Command {
  return COMMANDS.includes(value as Command);
}

/** A request, or a message saying what is wrong with the arguments. */
function readRequest(argv: readonly string[]): Request | string {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], allowPositionals: true, options: OPTIONS });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  const [command, ...extra] = parsed.positionals;
  if (!isCommand(command) || extra.length > 0) {
    return `Unknown command: ${parsed.positionals.join(' ') || '(none)'}`;
  }
  const allowed = OPTIONS_BY_COMMAND[command];
  const unused = (Object.keys(parsed.values) as OptionName[]).filter((name) => !allowed.includes(name));
  if (unused.length > 0) {
    const flags = unused.map((name) => `--${name}`).join(', ');
    const hint =
      command === 'restore-all' && unused.includes('crag')
        ? ' It replaces the whole database. To restore one crag, run npm run restore-crag.'
        : '';
    return `${command} does not take ${flags}.${hint} Nothing was changed.`;
  }
  if (command === 'backup' || command === 'list') return { command };

  const { crag, file, yes = false, 'allow-other-db': allowOtherDb = false } = parsed.values;
  if (!file || !parseBackupPath(file)) {
    return '--file must be a backup path such as backups/mongo/2026-12-01T21-00-00Z.json.gz. Run npm run list-backups to see them.';
  }
  if (command === 'restore-all') return { command: 'restore', file, yes, allowOtherDb };
  const check = validateCragId(crag ?? '');
  if (!check.ok) return `--crag: ${check.error}`;
  return { command: 'restore', file, cragId: check.value, yes, allowOtherDb };
}

function formatCounts(counts: BackupCounts): string {
  const parts = [
    `${counts.crags} crag(s)`,
    `${counts.sectors} sector(s)`,
    `${counts.members} member row(s)`,
    ...(counts.ascents !== undefined ? [`${counts.ascents} ascent(s)`] : []),
    ...(counts.routeComments !== undefined ? [`${counts.routeComments} route comment(s)`] : []),
    ...(counts.userProfiles !== undefined ? [`${counts.userProfiles} user profile(s)`] : []),
  ];
  return parts.join(', ');
}

/** What a whole-database restore keeps because the file, written before they were backed up, lacks them. */
function keptUserLists(backup: MongoBackup): string | null {
  const kept = [
    ...(backup.ascents ? [] : ['ascents']),
    ...(backup.routeComments ? [] : ['route comments']),
    ...(backup.userProfiles ? [] : ['user profiles']),
  ];
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0];
  return `${kept.slice(0, -1).join(', ')} and ${kept[kept.length - 1]}`;
}

async function runList(storage: BackupStorage): Promise<void> {
  const paths = await listBackups(storage);
  if (paths.length === 0) {
    console.log('No backups yet.');
    return;
  }
  console.log(`${paths.length} backup(s), newest first:`);
  for (const path of paths) console.log(`  ${path}`);
}

async function runBackup(db: Db, storage: BackupStorage): Promise<void> {
  const now = new Date();
  const { path, counts } = await createBackup(db, storage, now);
  console.log(`Saved ${path}: ${formatCounts(counts)}.`);
  const { deleted, failed } = await pruneBackups(storage, now);
  if (deleted.length === 0 && failed.length === 0) {
    console.log('No expired backups to delete.');
    return;
  }
  if (deleted.length > 0) {
    console.log(`Deleted ${deleted.length} expired backup(s):`);
    for (const path of deleted) console.log(`  ${path}`);
  }
  if (failed.length > 0) {
    // The job still fails, so someone sees it, but the new backup is saved.
    fail(`Could not delete ${failed.length} expired backup(s). ${path} is saved. The next run tries them again:`);
    for (const entry of failed) console.error(`  ${entry.path}: ${entry.reason}`);
  }
}

async function runRestore(db: Db, storage: BackupStorage, request: RestoreRequest): Promise<void> {
  const { file, cragId } = request;
  const backup = decodeBackup(await storage.download(file));
  const scope = cragId ? `crag "${cragId}"` : 'the whole database';
  const summary = await summarizeRestore(db, backup, cragId);

  console.log(`${file} was taken ${backup.createdAt.toISOString()} from database "${backup.db}".`);
  console.log(`For ${scope}, the file has ${formatCounts(summary.inFile)}.`);
  console.log(`For ${scope}, the database has ${formatCounts(summary.current)}.`);
  const kept = cragId ? null : keptUserLists(backup);
  if (kept) {
    console.log(`The file has no ${kept}, so the restore leaves the database's ${kept} as they are.`);
  }

  if (backup.db !== db.databaseName) {
    if (!request.allowOtherDb) {
      fail(
        `This backup is from database "${backup.db}", not "${db.databaseName}". ` +
          'Check MONGODB_DB, or add --allow-other-db to restore it here anyway. Nothing was restored.',
      );
      return;
    }
    console.log(`Note: you are restoring into database "${db.databaseName}".`);
  }
  if (summary.inFile.crags === 0) {
    fail(
      cragId
        ? `Crag "${cragId}" is not in this backup. Nothing was restored.`
        : 'This backup has no crags. Restoring it would empty the database. Nothing was restored.',
    );
    return;
  }
  if (!request.yes) {
    console.log(`Dry run. Add --yes to replace ${scope} with this backup.`);
    return;
  }

  const now = new Date();
  if (cragId) {
    const restored = await restoreCrag(db, backup, cragId, now);
    console.log(`Restored crag "${cragId}": ${formatCounts(restored.counts)}.`);
    if (restored.source === 'external') {
      console.log('This is an extracted crag. The next extract run will replace it again.');
    }
    return;
  }
  const counts = await restoreAll(db, backup, now);
  console.log(`Restored the whole database: ${formatCounts(counts)}.`);
}

async function main(): Promise<void> {
  const request = readRequest(process.argv.slice(2));
  if (typeof request === 'string') {
    fail(`${request}\n\n${USAGE}`);
    return;
  }
  const needsMongo = request.command !== 'list';
  if (needsMongo && !envValue('MONGODB_URI')) {
    fail('Set MONGODB_URI to the MongoDB connection string. This script does not fall back to localhost.');
    return;
  }
  if (needsMongo && !envValue('MONGODB_DB')) {
    fail('Set MONGODB_DB to the database name.');
    return;
  }

  let config: CloudConfig;
  let storage: BackupStorage;
  try {
    config = readCloudConfig({ firebaseUseEmulator: false });
    applyFirebaseEnv(config.firebase);
    initializeFirebase(config.firebase.useEmulator);
    storage = createFirebaseBackupStorage();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fail(`Stopped because the MongoDB or Firebase settings are invalid: ${reason}`);
    return;
  }
  const { firebase, mongo } = config;
  console.log(
    `Storage bucket ${firebase.storageBucket} (${firebase.useEmulator ? 'emulator' : 'production'}).`,
  );

  if (request.command === 'list') {
    await runList(storage);
    return;
  }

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
    const db = client.db(mongo.db);
    if (request.command === 'restore') {
      await runRestore(db, storage, request);
    } else {
      await runBackup(db, storage);
    }
  } finally {
    try {
      await client.close();
    } catch (error) {
      console.error('Failed to close MongoDB:', error);
    }
  }
}

main().catch((error: unknown) => {
  console.error('Mongo backup script failed:', error);
  process.exitCode = 1;
});
