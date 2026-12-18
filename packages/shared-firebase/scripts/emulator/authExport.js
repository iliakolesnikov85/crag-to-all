// Reads accounts and config from the Auth emulator's REST API and writes them
// as a snapshot's auth_export/, in the files firebase-tools imports.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { DEFAULT_AUTH_HOST } = require('./settings');

const DOWNLOAD_ACCOUNT_KIND = 'identitytoolkit#DownloadAccountResponse';
const MAX_ACCOUNT_PAGES = 1000;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isDownloadAccountResponse(value) {
  if (!isPlainObject(value)) return false;
  if (value.kind !== DOWNLOAD_ACCOUNT_KIND) return false;
  if (value.users !== undefined && !Array.isArray(value.users)) return false;
  return true;
}

function authAccountsPath(targetProjectId, pageToken) {
  const params = new URLSearchParams();
  if (pageToken) {
    params.set('maxResults', '1000');
    params.set('nextPageToken', pageToken);
  } else {
    params.set('maxResults', '-1');
  }
  return `/identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(targetProjectId)}/accounts:batchGet?${params}`;
}

function authConfigPath(targetProjectId) {
  return `/emulator/v1/projects/${encodeURIComponent(targetProjectId)}/config`;
}

function httpGet(host, port, urlPath, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    const request = http.get(
      {
        host,
        port,
        path: urlPath,
        headers: { Authorization: 'Bearer owner' },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('error', (error) => finish(reject, error));
        response.on('end', () => {
          if (response.statusCode >= 200 && response.statusCode < 300) {
            finish(resolve, body);
            return;
          }
          finish(
            reject,
            new Error(`Auth emulator request failed (${response.statusCode}): ${body.slice(0, 500)}`),
          );
        });
      },
    );
    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error('Auth emulator request timed out'));
    });
    request.on('error', (error) => finish(reject, error));
  });
}

function parseDownloadAccountBody(body) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    throw new Error('Auth account export was not JSON');
  }
  if (!isDownloadAccountResponse(parsed)) {
    throw new Error('Auth account export was not a download-account response');
  }
  const nextPageToken = typeof parsed.nextPageToken === 'string' ? parsed.nextPageToken : '';
  return { users: parsed.users, nextPageToken };
}

function parseAuthConfig(body) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    throw new Error('Auth config export was not JSON');
  }
  if (!isPlainObject(parsed)) {
    throw new Error('Auth config export was not an object');
  }
  return parsed;
}

/** Every account, as one download-account response. Pages are merged. */
async function downloadAccounts(host, port, targetProjectId, timeoutMs) {
  const firstBody = await httpGet(host, port, authAccountsPath(targetProjectId, ''), timeoutMs);
  const first = parseDownloadAccountBody(firstBody);
  if (!first.nextPageToken) return firstBody;
  const users = Array.isArray(first.users) ? first.users.slice() : [];
  const seen = new Set();
  let pageToken = first.nextPageToken;
  let pages = 0;
  while (pageToken) {
    pages += 1;
    if (pages > MAX_ACCOUNT_PAGES) throw new Error('Auth account export paginated too many times');
    if (seen.has(pageToken)) break;
    seen.add(pageToken);
    const body = await httpGet(host, port, authAccountsPath(targetProjectId, pageToken), timeoutMs);
    const page = parseDownloadAccountBody(body);
    if (Array.isArray(page.users)) users.push(...page.users);
    pageToken = page.nextPageToken;
  }
  return `${JSON.stringify({ kind: DOWNLOAD_ACCOUNT_KIND, users }, null, 2)}\n`;
}

function hashAuthBodies(accounts, config) {
  return crypto.createHash('sha256').update(accounts).update('\0').update(config).digest('hex');
}

function isCompleteAuthExport(authExportDir) {
  const accountsPath = path.join(authExportDir, 'accounts.json');
  const configPath = path.join(authExportDir, 'config.json');
  if (!fs.existsSync(accountsPath) || !fs.existsSync(configPath)) return false;
  try {
    const accounts = JSON.parse(fs.readFileSync(accountsPath, 'utf8'));
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!isDownloadAccountResponse(accounts)) return false;
    if (!isPlainObject(config)) return false;
    return true;
  } catch (error) {
    return false;
  }
}

/** Accounts in a snapshot directory's auth_export, or 0 when it has none that can be read. */
function countSavedUsers(dir) {
  const accountsPath = path.join(dir, 'auth_export', 'accounts.json');
  if (!fs.existsSync(accountsPath)) return 0;
  try {
    const parsed = JSON.parse(fs.readFileSync(accountsPath, 'utf8'));
    if (!isDownloadAccountResponse(parsed) || !Array.isArray(parsed.users)) return 0;
    return parsed.users.length;
  } catch (error) {
    return 0;
  }
}

/** Hash of a snapshot directory's auth_export, or null when it is incomplete. */
function hashAuthDir(dir) {
  const authExportDir = path.join(dir, 'auth_export');
  if (!isCompleteAuthExport(authExportDir)) return null;
  const accounts = fs.readFileSync(path.join(authExportDir, 'accounts.json'));
  const config = fs.readFileSync(path.join(authExportDir, 'config.json'));
  return hashAuthBodies(accounts, config);
}

/** Copies live's auth_export into incoming when incoming has no complete one. */
function preservePreviousAuth(incomingDirectory, liveDirectory) {
  const dest = path.join(incomingDirectory, 'auth_export');
  if (isCompleteAuthExport(dest)) return true;
  fs.rmSync(dest, { recursive: true, force: true });
  const src = path.join(liveDirectory, 'auth_export');
  if (!isCompleteAuthExport(src)) return false;
  fs.cpSync(src, dest, { recursive: true });
  return isCompleteAuthExport(dest);
}

async function exportAuthToDirectory(destDir, options) {
  const host = options.host || DEFAULT_AUTH_HOST;
  const port = options.port;
  const targetProjectId = options.projectId;
  const timeoutMs = options.timeoutMs || 60 * 1000;
  if (!targetProjectId) throw new Error('Auth export needs a project id');
  if (!Number.isInteger(port)) throw new Error('Auth export needs a port');
  const accountsBody = await downloadAccounts(host, port, targetProjectId, timeoutMs);
  const configBody = await httpGet(host, port, authConfigPath(targetProjectId), timeoutMs);
  parseAuthConfig(configBody);
  const authExport = path.join(destDir, 'auth_export');
  fs.rmSync(authExport, { recursive: true, force: true });
  fs.mkdirSync(authExport, { recursive: true });
  fs.writeFileSync(path.join(authExport, 'accounts.json'), accountsBody);
  fs.writeFileSync(path.join(authExport, 'config.json'), configBody);
}

/**
 * The emulator's current accounts as `{ hash, users }`, hashed the same way as
 * a saved auth_export. Null when it does not answer, or has more than one page.
 */
async function readAuthState({ host, port, projectId }) {
  try {
    const accounts = await httpGet(host, port, authAccountsPath(projectId, ''), 2000);
    const config = await httpGet(host, port, authConfigPath(projectId), 2000);
    const parsed = parseDownloadAccountBody(accounts);
    if (parsed.nextPageToken) return null;
    JSON.parse(config);
    const users = Array.isArray(parsed.users) ? parsed.users.length : 0;
    return { hash: hashAuthBodies(accounts, config), users };
  } catch (error) {
    return null;
  }
}

module.exports = {
  countSavedUsers,
  exportAuthToDirectory,
  hashAuthDir,
  isCompleteAuthExport,
  preservePreviousAuth,
  readAuthState,
};
