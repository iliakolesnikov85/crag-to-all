// An emulator snapshot is a directory as firebase-tools exports it:
// firebase-export-metadata.json, storage_export/ and, when saved, auth_export/.
// `dirs` is { live, incoming, previous }: a new snapshot is written to
// incoming, then swapped in with live kept as previous until the swap is done.
const fs = require('fs');
const path = require('path');

function countExportObjects(storageExportDir) {
  const metadataDir = path.join(storageExportDir, 'metadata');
  const blobsDir = path.join(storageExportDir, 'blobs');
  if (!fs.existsSync(metadataDir) || !fs.existsSync(blobsDir)) return null;
  if (!fs.existsSync(path.join(storageExportDir, 'buckets.json'))) return null;
  let metas;
  let blobs;
  try {
    metas = fs.readdirSync(metadataDir).filter((name) => name.endsWith('.json'));
    blobs = new Set(fs.readdirSync(blobsDir));
  } catch (error) {
    console.warn(`Could not read storage export at ${storageExportDir}:`, error);
    return null;
  }
  for (const meta of metas) {
    const id = meta.slice(0, -'.json'.length);
    if (!blobs.has(id)) return null;
  }
  return metas.length;
}

function readCompleteExportCount(dir) {
  if (!fs.existsSync(path.join(dir, 'firebase-export-metadata.json'))) return null;
  return countExportObjects(path.join(dir, 'storage_export'));
}

function isCompleteExport(dir) {
  return readCompleteExportCount(dir) !== null;
}

function recoverExportDirs(dirs) {
  if (isCompleteExport(dirs.incoming)) {
    fs.rmSync(dirs.previous, { recursive: true, force: true });
    if (fs.existsSync(dirs.live)) fs.renameSync(dirs.live, dirs.previous);
    fs.renameSync(dirs.incoming, dirs.live);
    fs.rmSync(dirs.previous, { recursive: true, force: true });
    return;
  }
  if (!isCompleteExport(dirs.live) && isCompleteExport(dirs.previous)) {
    fs.rmSync(dirs.live, { recursive: true, force: true });
    fs.renameSync(dirs.previous, dirs.live);
  }
  if (isCompleteExport(dirs.live)) {
    fs.rmSync(dirs.incoming, { recursive: true, force: true });
    fs.rmSync(dirs.previous, { recursive: true, force: true });
  }
}

function commitImportedSnapshot(dirs, options) {
  const count = readCompleteExportCount(dirs.incoming);
  if (count === null) {
    throw new Error('Storage export is incomplete');
  }
  if (options.rejectShrink && options.committedCount > 0 && count < options.committedCount) {
    fs.rmSync(dirs.incoming, { recursive: true, force: true });
    throw new Error(`Refusing to replace ${options.committedCount} stored files with ${count}`);
  }
  fs.rmSync(dirs.previous, { recursive: true, force: true });
  if (fs.existsSync(dirs.live)) fs.renameSync(dirs.live, dirs.previous);
  try {
    fs.renameSync(dirs.incoming, dirs.live);
  } catch (error) {
    console.error('Could not move the new emulator snapshot into place:', error);
    if (!fs.existsSync(dirs.live) && fs.existsSync(dirs.previous)) {
      fs.renameSync(dirs.previous, dirs.live);
    }
    throw error;
  }
  fs.rmSync(dirs.previous, { recursive: true, force: true });
  return count;
}

/** `options.version` is the firebase-tools version that wrote the snapshot. */
function writeExportMetadata(dir, options) {
  const version = options.version;
  const metadata = { version };
  if (options.includeAuth) {
    metadata.auth = {
      version,
      path: 'auth_export',
    };
  }
  metadata.storage = {
    version,
    path: 'storage_export',
  };
  fs.writeFileSync(
    path.join(dir, 'firebase-export-metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
  );
}

module.exports = {
  commitImportedSnapshot,
  countExportObjects,
  isCompleteExport,
  recoverExportDirs,
  writeExportMetadata,
};
