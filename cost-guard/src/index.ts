import { cloudEvent, type CloudEventFunction } from '@google-cloud/functions-framework';
import { readConfig } from './config';
import { createGoogleApi } from './googleApi';
import { runGuard } from './guard';
import { jsonLog } from './log';

// Read at cold start, so a bad setting fails the deploy's first run, not an emergency.
const config = readConfig();
const api = createGoogleApi();

/** Eventarc delivers a Pub/Sub message as `{ message: { data: <base64>, publishTime } }`. */
interface PubSubEventData {
  message?: { data?: string; publishTime?: string };
}

const handle: CloudEventFunction<PubSubEventData> = async (event) => {
  const message = event.data?.message;
  // The event's own time is the publish time too; it covers a message without one.
  const publishTime = message?.publishTime ?? event.time;
  await runGuard({ api, config, log: jsonLog, now: Date.now }, { data: message?.data, publishTime });
};

cloudEvent('costGuard', handle);
