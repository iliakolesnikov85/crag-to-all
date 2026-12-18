const fs = require('fs');
const path = require('path');

const DEFAULT_STORAGE_PORT = 9199;
const DEFAULT_AUTH_HOST = '127.0.0.1';
const DEFAULT_AUTH_PORT = 9099;
// firebase-tools starts the hub on 4400 unless firebase.json sets emulators.hub.port.
const DEFAULT_HUB_PORT = 4400;
const DEFAULT_PROJECT_ID = 'crag-to-all';
const DEFAULT_CLI_VERSION = '13.35.1';

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.warn(`Could not read ${label}:`, error);
    return null;
  }
}

function emulatorSection(config, name) {
  const section = config && config.emulators && config.emulators[name];
  return section && typeof section === 'object' ? section : {};
}

function portOr(value, fallback) {
  return Number.isInteger(value) ? value : fallback;
}

function nonBlankOr(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/**
 * Emulator ports and host from firebase.json, the project id from .firebaserc,
 * and the installed firebase-tools version. A file that cannot be read gives
 * the defaults.
 */
function readEmulatorSettings(pkgRoot) {
  const config = readJson(path.join(pkgRoot, 'firebase.json'), 'firebase.json');
  const rc = readJson(path.join(pkgRoot, '.firebaserc'), 'project id from .firebaserc');
  const cli = readJson(
    path.join(pkgRoot, 'node_modules', 'firebase-tools', 'package.json'),
    'firebase-tools version',
  );
  const auth = emulatorSection(config, 'auth');
  return {
    storagePort: portOr(emulatorSection(config, 'storage').port, DEFAULT_STORAGE_PORT),
    authHost: nonBlankOr(auth.host, DEFAULT_AUTH_HOST),
    authPort: portOr(auth.port, DEFAULT_AUTH_PORT),
    hubPort: portOr(emulatorSection(config, 'hub').port, DEFAULT_HUB_PORT),
    projectId: nonBlankOr(rc && rc.projects && rc.projects.default, DEFAULT_PROJECT_ID),
    cliVersion: nonBlankOr(cli && cli.version, DEFAULT_CLI_VERSION),
  };
}

module.exports = { DEFAULT_AUTH_HOST, readEmulatorSettings };
