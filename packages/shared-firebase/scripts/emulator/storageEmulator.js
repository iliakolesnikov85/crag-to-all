const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const STORAGE_HOST = '127.0.0.1';
const EXPORT_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Count, total size and newest change time of the Storage emulator's blob
 * files, as one string: it changes whenever an upload or delete lands.
 */
function tempBlobSignature() {
  const dir = path.join(os.tmpdir(), 'firebase', 'storage', 'blobs');
  if (!fs.existsSync(dir)) return null;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    console.warn('Could not read the storage emulator temp directory:', error);
    return null;
  }
  let bytes = 0;
  let newest = 0;
  let files = 0;
  for (const name of names) {
    try {
      const stat = fs.statSync(path.join(dir, name));
      if (!stat.isFile()) continue;
      files += 1;
      bytes += stat.size;
      if (stat.mtimeMs > newest) newest = stat.mtimeMs;
    } catch (error) {
      console.warn(`Could not stat storage temp file ${name}:`, error);
    }
  }
  return `${files}:${bytes}:${newest}`;
}

/** Asks the Storage emulator to export everything to `storageExportPath`. */
function postExport(port, storageExportPath) {
  const payload = JSON.stringify({ path: storageExportPath, initiatedBy: 'wrapper' });
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: STORAGE_HOST,
        port,
        path: '/internal/export',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          if (response.statusCode >= 200 && response.statusCode < 300) {
            resolve();
            return;
          }
          reject(new Error(`Storage export failed (${response.statusCode}): ${body}`));
        });
      },
    );
    request.setTimeout(EXPORT_TIMEOUT_MS, () => {
      request.destroy(new Error('Storage export timed out'));
    });
    request.on('error', reject);
    request.write(payload);
    request.end();
  });
}

/** Whether the Storage emulator answers HTTP at all. */
function storageReady(port) {
  return new Promise((resolve) => {
    const request = http.get({ host: STORAGE_HOST, port, path: '/' }, (response) => {
      response.resume();
      resolve(true);
    });
    request.setTimeout(1000, () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

module.exports = { postExport, storageReady, tempBlobSignature };
