// Starts the Auth, Storage and UI emulators, and saves their data into
// emulator-data while they run. The pieces it uses live in ./emulator.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  countSavedUsers,
  exportAuthToDirectory,
  hashAuthDir,
  isCompleteAuthExport,
  preservePreviousAuth,
  readAuthState,
} = require('./emulator/authExport');
const { keepSavedAccountsInsteadOfEmptyList, nextAuthWatch } = require('./emulator/authWatch');
const { hubLocatorPath, originAnswers, removeStaleHubLocator } = require('./emulator/hubLocator');
const { readEmulatorSettings } = require('./emulator/settings');
const {
  commitImportedSnapshot,
  countExportObjects,
  recoverExportDirs,
  writeExportMetadata,
} = require('./emulator/snapshotDirs');
const { postExport, storageReady, tempBlobSignature } = require('./emulator/storageEmulator');

const pkgRoot = path.join(__dirname, '..');
const liveDir = path.join(pkgRoot, 'emulator-data');
const incomingDir = path.join(pkgRoot, 'emulator-data-incoming');
const previousDir = path.join(pkgRoot, 'emulator-data-previous');
const exportDirs = { live: liveDir, incoming: incomingDir, previous: previousDir };

const POLL_MS = 2000;
const CHECKPOINT_MS = 20000;

/** Ports, host, project id and CLI version: set once by main(). */
let settings = null;
let committedCount = 0;
let exporting = false;
let polling = false;
let stopRequested = false;
let baselineStorage = null;
let pendingStorage = null;
let baselineAuth = null;
let pendingAuth = null;
let authWatched = false;
let authWatch = { candidate: null, polls: 0, emptySince: 0 };
let savedAuthHash = null;
let savedAuthUsers = 0;
let lastAuthErrorLog = 0;
let lastEmptyAuthLog = 0;
let dirtySince = 0;
let emulatorStatus = null;

function authTarget() {
  return { host: settings.authHost, port: settings.authPort, projectId: settings.projectId };
}

function rememberSavedAuth() {
  savedAuthHash = hashAuthDir(liveDir);
  savedAuthUsers = countSavedUsers(liveDir);
}

function logAuthExportFailure(error, keptPrevious) {
  const now = Date.now();
  if (now - lastAuthErrorLog < CHECKPOINT_MS) return;
  lastAuthErrorLog = now;
  console.error('Could not export auth accounts; keeping the storage snapshot:', error);
  if (keptPrevious) console.warn('Kept the previous auth accounts in this snapshot.');
}

function logKeptEmptyAuth() {
  const now = Date.now();
  if (now - lastEmptyAuthLog < CHECKPOINT_MS) return;
  lastEmptyAuthLog = now;
  console.warn('Auth emulator returned no accounts; kept the previous accounts in this snapshot.');
}

function observeAuth(authState) {
  const step = nextAuthWatch(authWatch, authState, savedAuthUsers, Date.now(), CHECKPOINT_MS);
  authWatch = step.watch;
  return step.ready;
}

async function saveSnapshot(options) {
  fs.rmSync(incomingDir, { recursive: true, force: true });
  const storageExport = path.join(incomingDir, 'storage_export');
  fs.mkdirSync(storageExport, { recursive: true });
  try {
    await postExport(settings.storagePort, storageExport);
  } catch (error) {
    fs.rmSync(incomingDir, { recursive: true, force: true });
    throw error;
  }

  let authFresh = false;
  let authError = null;
  try {
    await exportAuthToDirectory(incomingDir, authTarget());
    if (!isCompleteAuthExport(path.join(incomingDir, 'auth_export'))) {
      throw new Error('Auth export is incomplete');
    }
    authFresh = true;
  } catch (error) {
    authError = error;
  }

  let includeAuth = authFresh;
  let keptPreviousAccounts = false;
  if (authFresh) {
    try {
      keptPreviousAccounts = keepSavedAccountsInsteadOfEmptyList(
        incomingDir,
        liveDir,
        savedAuthUsers,
        authWatch.emptySince,
        Date.now(),
        CHECKPOINT_MS,
      );
    } catch (error) {
      fs.rmSync(incomingDir, { recursive: true, force: true });
      throw error;
    }
    if (keptPreviousAccounts) {
      authFresh = false;
      includeAuth = true;
      logKeptEmptyAuth();
    }
  } else {
    try {
      includeAuth = preservePreviousAuth(incomingDir, liveDir);
    } catch (error) {
      console.error('Could not keep the previous auth accounts:', error);
      fs.rmSync(path.join(incomingDir, 'auth_export'), { recursive: true, force: true });
      includeAuth = false;
    }
    logAuthExportFailure(authError, includeAuth);
  }

  try {
    writeExportMetadata(incomingDir, { includeAuth, version: settings.cliVersion });
    const count = commitImportedSnapshot(exportDirs, {
      rejectShrink: options.rejectShrink,
      committedCount,
    });
    committedCount = count;
    if (authFresh) {
      console.log(`Saved emulator snapshot (${count} files, auth accounts) to emulator-data`);
    } else if (keptPreviousAccounts) {
      console.log(`Saved emulator snapshot (${count} files, previous auth accounts) to emulator-data`);
    } else {
      console.log(`Saved emulator storage (${count} files) to emulator-data`);
    }
    return { count, authFresh };
  } catch (error) {
    fs.rmSync(incomingDir, { recursive: true, force: true });
    throw error;
  }
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function beginSave(options) {
  if (exporting) return null;
  exporting = true;
  try {
    return await saveSnapshot(options);
  } catch (error) {
    console.error('Could not save emulator data:', error);
    return null;
  } finally {
    exporting = false;
  }
}

function exitIfEmulatorStopped() {
  if (!emulatorStatus || exporting || stopRequested) return;
  process.exit(emulatorStatus.code);
}

async function pollEmulators() {
  if (stopRequested || exporting || polling) return;
  polling = true;
  try {
    if (!(await storageReady(settings.storagePort))) return;
    if (stopRequested || exporting) return;

    const storageSig = tempBlobSignature();
    const authState = await readAuthState(authTarget());
    if (stopRequested || exporting) return;
    const authReady = observeAuth(authState);

    if (authReady && !authWatched) {
      authWatched = true;
      baselineAuth = savedAuthHash;
      pendingAuth = authState.hash;
      console.log('Watching Auth emulator accounts to save into emulator-data');
    }

    if (!storageSig) return;

    if (!baselineStorage) {
      if (storageSig === pendingStorage) {
        baselineStorage = storageSig;
        console.log('Watching Firebase Storage for changes to save into emulator-data');
      }
      pendingStorage = storageSig;
      if (!baselineStorage) return;
    }

    const storageDirty = storageSig !== baselineStorage;
    const authDirty = Boolean(authWatched && authState && authState.hash !== baselineAuth);
    if (!storageDirty && !authDirty) {
      dirtySince = 0;
      pendingStorage = storageSig;
      if (authState) pendingAuth = authState.hash;
      return;
    }

    const now = Date.now();
    if (!dirtySince) dirtySince = now;
    const storageStable = storageSig === pendingStorage;
    const authStable = !authDirty || authState.hash === pendingAuth;
    pendingStorage = storageSig;
    if (authState) pendingAuth = authState.hash;
    const due = (storageStable && authStable) || now - dirtySince >= CHECKPOINT_MS;
    if (!due || stopRequested || exporting) return;

    const saved = await beginSave({ rejectShrink: false });
    if (saved) {
      baselineStorage = storageSig;
      if (saved.authFresh && authState) {
        baselineAuth = authState.hash;
        pendingAuth = authState.hash;
        authWatched = true;
      }
      rememberSavedAuth();
      dirtySince = 0;
    }
    exitIfEmulatorStopped();
  } finally {
    polling = false;
  }
}

async function flushAndExit(child) {
  while (exporting || polling) await delay(50);
  const storagePending = Boolean(baselineStorage && pendingStorage && pendingStorage !== baselineStorage);
  const authPending = Boolean(authWatched && pendingAuth !== baselineAuth);
  if (storagePending || authPending) await beginSave({ rejectShrink: true });
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
  }
  process.exit(emulatorStatus ? emulatorStatus.code : 0);
}

function ensureJava() {
  const javaCheck = spawnSync('java', ['-version'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (javaCheck.error) {
    console.error(
      'Firebase emulators need Java 21+ on PATH (`java -version`) for Storage. Install a JDK and restart the terminal.',
    );
    process.exit(1);
  }
}

async function removeLeftoverHubLocator() {
  try {
    const locatorPath = hubLocatorPath(settings.projectId);
    // Long enough for a live hub that is slow to answer. A dead one refuses the
    // connection sooner: at once on macOS and Linux, after about 2 s on Windows.
    const isAnswering = (origin) => originAnswers(origin, 3000);
    const fallbackOrigins = [`http://127.0.0.1:${settings.hubPort}`, `http://[::1]:${settings.hubPort}`];
    if (await removeStaleHubLocator(locatorPath, isAnswering, fallbackOrigins)) {
      console.log(`Removed ${locatorPath}, left by an earlier emulator run that was stopped`);
    }
  } catch (error) {
    console.warn('Could not check the emulator hub locator file:', error);
  }
}

async function main() {
  ensureJava();
  settings = readEmulatorSettings(pkgRoot);
  recoverExportDirs(exportDirs);
  fs.mkdirSync(liveDir, { recursive: true });
  committedCount = countExportObjects(path.join(liveDir, 'storage_export')) ?? 0;
  rememberSavedAuth();
  await removeLeftoverHubLocator();

  const firebaseJs = path.join(pkgRoot, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
  // Ctrl-C on Windows kills the process before --export-on-exit finishes, and that
  // export deletes emulator-data before the replacement is moved into place.
  // Snapshots are written while the emulator is still running instead. Auth accounts
  // are written into the same snapshot. A failed auth read must not discard storage.
  const child = spawn(
    process.execPath,
    [firebaseJs, 'emulators:start', '--only', 'auth,storage,ui', '--import=./emulator-data'],
    {
      cwd: pkgRoot,
      stdio: 'inherit',
    },
  );

  child.on('error', (error) => {
    console.error('Failed to start Firebase emulators:', error);
    process.exit(1);
  });

  child.on('exit', (code) => {
    emulatorStatus = { code: code ?? 1 };
    exitIfEmulatorStopped();
  });

  const timer = setInterval(() => {
    pollEmulators().catch((error) => {
      console.error('Emulator watch failed:', error);
    });
  }, POLL_MS);
  timer.unref();

  const requestStop = () => {
    if (stopRequested) {
      console.error('Forced stop.');
      child.kill();
      process.exit(1);
    }
    stopRequested = true;
    console.log('\nSaving emulator data before exit...');
    flushAndExit(child).catch((error) => {
      console.error('Failed while saving emulator data on exit:', error);
      process.exit(emulatorStatus ? emulatorStatus.code : 1);
    });
  };

  process.on('SIGINT', requestStop);
  process.on('SIGTERM', requestStop);
}

main().catch((error) => {
  console.error('Failed to start Firebase emulators:', error);
  process.exit(1);
});
