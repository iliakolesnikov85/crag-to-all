const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Same path firebase-tools uses for its hub locator (EmulatorHub.getLocatorFilePath).
function hubLocatorPath(targetProjectId) {
  return path.join(os.tmpdir(), `hub-${targetProjectId}.json`);
}

function originAnswers(origin, timeoutMs) {
  return new Promise((resolve) => {
    let request;
    try {
      request = http.get(origin, (response) => {
        response.resume();
        resolve(true);
      });
    } catch {
      resolve(false);
      return;
    }
    request.setTimeout(timeoutMs, () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

// firebase-tools deletes its hub locator only on a clean shutdown. This script stops
// the emulator with child.kill(), which on Windows ends it at once, so the file stays
// and every later start warns about "multiple instances". Delete the file when no hub
// answers at the origins it lists. Keep it when one answers: then a second suite is
// really running and the warning is true.
// A file that lists no origins may be one a starting emulator is still writing, so
// ask `fallbackOrigins`, the configured hub port, instead. A file that cannot be read
// at all (locked, no permission) is left alone.
async function removeStaleHubLocator(locatorPath, isAnswering, fallbackOrigins = []) {
  let text;
  try {
    text = fs.readFileSync(locatorPath, 'utf8');
  } catch {
    return false;
  }
  let locator = null;
  try {
    locator = JSON.parse(text);
  } catch {
    // Checked below through fallbackOrigins.
  }
  const listed = locator && Array.isArray(locator.origins)
    ? locator.origins.filter((origin) => typeof origin === 'string')
    : [];
  const origins = listed.length > 0 ? listed : fallbackOrigins;
  // Ask all at once, so the wait is one timeout however many origins there are.
  const answers = await Promise.all(origins.map((origin) => isAnswering(origin)));
  if (answers.some(Boolean)) return false;
  fs.rmSync(locatorPath, { force: true });
  return true;
}

module.exports = { hubLocatorPath, originAnswers, removeStaleHubLocator };
