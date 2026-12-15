import { describeConflicts, type RebaseOptions, type RebaseResult } from '../utils/editors/rebase';
import type { EditConflict } from '../utils/editors/threeWayMerge';
import { isVersionConflict } from './apiError';

/** Sends, merges onto the latest copy, and sends again at most this many times in all. */
const MAX_ATTEMPTS = 3;

export interface SaveWithRebaseOptions<B extends { version: number }, P, S> {
  /** What `patch` was made from. Its version goes with the first send. */
  base: B;
  patch: P;
  /**
   * After a reported conflict: resolve conflicts with this save's values. Set
   * it, even to false, only for a form whose next save does that: a reported
   * conflict then tells the person to save again.
   */
  overwrite?: boolean;
  send: (version: number, patch: P) => Promise<S>;
  /** The current copy, also written to the cache. Null when it was deleted. */
  fetchLatest: () => Promise<B | null>;
  rebase: (base: B, patch: P, latest: B, options: RebaseOptions) => RebaseResult<P>;
  /** The error message when `fetchLatest` finds nothing. */
  goneMessage: string;
}

/** Someone else changed what this save changes. The cache already shows their version. */
export class EditConflictError extends Error {
  readonly conflicts: readonly EditConflict[];

  /** `saveAgain`: the form's next save puts this change over theirs. */
  constructor(conflicts: readonly EditConflict[], saveAgain: boolean) {
    super(
      `Someone else changed ${describeConflicts(conflicts)} while you were editing. `
      + 'The page now shows their version.'
      + (saveAgain ? ' Save again to put your change over it.' : ''),
    );
    this.name = 'EditConflictError';
    this.conflicts = conflicts;
  }
}

/** Someone else deleted what this save changes, so it was not saved. */
export class EditTargetGoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EditTargetGoneError';
  }
}

/**
 * Saves `patch`. When someone else saved first, the server answers 409: this
 * merges the patch onto the latest copy and sends it again. Parts that both
 * changed throw `EditConflictError`, unless `overwrite` resolves them.
 */
export async function saveWithRebase<B extends { version: number }, P, S>(
  options: SaveWithRebaseOptions<B, P, S>,
): Promise<S> {
  let { base, patch } = options;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await options.send(base.version, patch);
    } catch (error) {
      if (!isVersionConflict(error) || attempt >= MAX_ATTEMPTS) throw error;
    }
    const latest = await options.fetchLatest();
    if (!latest) throw new EditTargetGoneError(options.goneMessage);
    const rebased = options.rebase(base, patch, latest, { preferMine: options.overwrite === true });
    if (!rebased.ok) throw new EditConflictError(rebased.conflicts, options.overwrite !== undefined);
    base = latest;
    patch = rebased.patch;
  }
}
