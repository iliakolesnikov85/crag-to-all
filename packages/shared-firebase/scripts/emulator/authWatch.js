// The Auth emulator answers before import finishes. An empty list in that window
// is not a real deletion. The watch withholds the baseline, and a storage
// checkpoint must not commit the empty list until this same hold has elapsed.
const fs = require('fs');
const path = require('path');
const { countSavedUsers, preservePreviousAuth } = require('./authExport');

function emptyAccountListIsPremature(exportedUsers, savedUsers, emptySince, now, holdMs) {
  if (exportedUsers > 0 || savedUsers <= 0) return false;
  if (!emptySince) return true;
  return now - emptySince < holdMs;
}

function keepSavedAccountsInsteadOfEmptyList(incomingDirectory, liveDirectory, savedUsers, emptySince, now, holdMs) {
  if (!emptyAccountListIsPremature(
    countSavedUsers(incomingDirectory),
    savedUsers,
    emptySince,
    now,
    holdMs,
  )) {
    return false;
  }
  const dest = path.join(incomingDirectory, 'auth_export');
  fs.rmSync(dest, { recursive: true, force: true });
  let kept = false;
  try {
    kept = preservePreviousAuth(incomingDirectory, liveDirectory);
  } catch (error) {
    console.error('Could not keep the previous auth accounts:', error);
    fs.rmSync(dest, { recursive: true, force: true });
    throw error;
  }
  if (!kept) {
    throw new Error('Refusing to replace saved auth accounts with an empty list');
  }
  return true;
}

/**
 * One poll of the account watch. `ready` once the same accounts were read
 * twice in a row, and an empty list has outlasted the hold.
 */
function nextAuthWatch(watch, authState, savedUsers, now, emptyHoldMs) {
  if (!authState) {
    return { watch: { candidate: null, polls: 0, emptySince: 0 }, ready: false };
  }
  let candidate = watch.candidate;
  let polls = watch.polls;
  let emptySince = watch.emptySince;
  if (authState.hash === candidate) {
    polls += 1;
  } else {
    candidate = authState.hash;
    polls = 1;
    emptySince = 0;
  }
  const next = { candidate, polls, emptySince };
  if (authState.users === 0 && savedUsers > 0 && !next.emptySince) next.emptySince = now;
  if (emptyAccountListIsPremature(authState.users, savedUsers, next.emptySince, now, emptyHoldMs)) {
    return { watch: next, ready: false };
  }
  return { watch: next, ready: next.polls >= 2 };
}

module.exports = {
  emptyAccountListIsPremature,
  keepSavedAccountsInsteadOfEmptyList,
  nextAuthWatch,
};
