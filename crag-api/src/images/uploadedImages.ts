import { ImagePixelLimitError, UnreadableImageError } from '@crag-to-all/shared-firebase/images';
import { badRequest } from '../http/errors';
import { logWarn } from '../log/logger';

/** Settles when the upload being processed is done. Uploads wait on it in turn. */
let processingQueue: Promise<unknown> = Promise.resolve();

/** Runs `task` after every task queued before it has settled, failed ones included. */
function runOneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const result = processingQueue.then(task);
  processingQueue = result.catch(() => undefined);
  return result;
}

/**
 * A 400 when the image is to blame. Anything else, such as running out of
 * memory, stays an error (a 500). An unreadable image is logged, so a server
 * fault behind it shows in the logs.
 */
function uploadFailure(error: unknown, label: string): unknown {
  if (error instanceof ImagePixelLimitError) {
    return badRequest(`image must be at most ${error.maxMegapixels} megapixels`);
  }
  if (error instanceof UnreadableImageError) {
    logWarn(`Could not read an uploaded ${label}`, {}, error.cause);
    return badRequest('Could not read this image');
  }
  return error;
}

/**
 * Runs `convert`, a conversion from `@crag-to-all/shared-firebase/images`, on
 * an uploaded photo. The size limits there hold for one decode at a time, and
 * the instance serves many requests at once (apphosting.yaml), so uploads of
 * every kind are converted one after another; others wait their turn. `label`
 * names the upload in the log, such as `gallery image` or `topo`.
 */
export function convertUploadedImage<T>(label: string, convert: () => Promise<T>): Promise<T> {
  return runOneAtATime(async () => {
    try {
      return await convert();
    } catch (error) {
      throw uploadFailure(error, label);
    }
  });
}
