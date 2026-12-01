import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mapLimit } from './mapLimit';

const HOSTING_API = 'https://firebasehosting.googleapis.com/v1beta1';
const CLONE_POLLS = 30;
const CLONE_POLL_MS = 1000;
/** Files per populateFiles call. The firebase CLI sends batches of this size. */
const POPULATE_BATCH = 1000;
/** Most file uploads in flight at once. */
const UPLOAD_CONCURRENCY = 8;

interface HostedFile {
  /** Its path in the Hosting version, such as `/roshka/index.html`. */
  path: string;
  content: string;
}

interface PublishFilesInput {
  siteId: string;
  files: readonly HostedFile[];
  /**
   * Path regexes the clone of the live version leaves out. Every path in
   * `files` should match one, and a live file that matches one but is not in
   * `files` is dropped.
   */
  exclude: readonly string[];
  fetchImpl?: typeof fetch;
  getAccessToken: () => Promise<string>;
  wait?: (ms: number) => Promise<void>;
}

interface GzippedFile {
  path: string;
  body: Uint8Array<ArrayBuffer>;
  hash: string;
}

interface HostingCall {
  siteId: string;
  fetchImpl: typeof fetch;
  getAccessToken: () => Promise<string>;
  wait: (ms: number) => Promise<void>;
}

interface OperationBody {
  done: boolean;
  name?: string;
  response?: unknown;
  errorMessage?: string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function gzipFile({ path, content }: HostedFile): GzippedFile {
  const gzipped = gzipSync(Buffer.from(content, 'utf8'));
  const body = new Uint8Array(gzipped.byteLength);
  body.set(gzipped);
  const hash = createHash('sha256').update(body).digest('hex');
  return { path, body, hash };
}

function batches<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }
  return result;
}

function operationUrl(name: string): string {
  if (name.startsWith('https://')) return name;
  return `${HOSTING_API}/${name.replace(/^\/+/, '')}`;
}

function asOperation(body: unknown): OperationBody {
  if (!isRecord(body)) return { done: false };
  const error = isRecord(body.error) && typeof body.error.message === 'string'
    ? body.error.message
    : undefined;
  return {
    done: body.done === true,
    name: typeof body.name === 'string' ? body.name : undefined,
    response: body.response,
    errorMessage: error,
  };
}

function liveVersionName(body: unknown): string {
  if (!isRecord(body) || !isRecord(body.release) || !isRecord(body.release.version)) {
    throw new Error('Live channel has no version to clone');
  }
  const name = body.release.version.name;
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('Live channel has no version to clone');
  }
  return name;
}

function versionFromOperation(operation: OperationBody): string {
  if (operation.errorMessage) {
    throw new Error(`Hosting clone failed: ${operation.errorMessage}`);
  }
  if (
    !isRecord(operation.response)
    || typeof operation.response.name !== 'string'
    || !operation.response.name.includes('/versions/')
  ) {
    throw new Error('Hosting clone finished without a version name');
  }
  return operation.response.name;
}

function uploadPlan(body: unknown): { hashes: string[]; uploadUrl: string } {
  if (!isRecord(body)) throw new Error('populateFiles returned an empty body');
  const hashes = Array.isArray(body.uploadRequiredHashes)
    ? body.uploadRequiredHashes.filter((item): item is string => typeof item === 'string')
    : [];
  if (hashes.length === 0) return { hashes, uploadUrl: '' };
  if (typeof body.uploadUrl !== 'string' || body.uploadUrl.length === 0) {
    throw new Error('populateFiles did not return an upload URL');
  }
  return { hashes, uploadUrl: body.uploadUrl.replace(/\/+$/, '') };
}

async function readJson(response: Response, label: string): Promise<unknown> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${label} returned ${response.status}: ${text.slice(0, 500)}`);
  }
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    console.error(`${label} returned invalid JSON:`, error);
    throw new Error(`${label} returned invalid JSON`);
  }
}

async function hostingRequest(
  call: HostingCall,
  method: string,
  url: string,
  body?: string | Uint8Array<ArrayBuffer>,
  contentType?: string,
): Promise<Response> {
  const token = await call.getAccessToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (contentType) headers['Content-Type'] = contentType;
  return call.fetchImpl(url, { method, headers, body });
}

async function requestJson(
  call: HostingCall,
  method: string,
  url: string,
  label: string,
  body?: unknown,
): Promise<unknown> {
  const response = await hostingRequest(
    call,
    method,
    url,
    body === undefined ? undefined : JSON.stringify(body),
    body === undefined ? undefined : 'application/json',
  );
  return readJson(response, label);
}

async function clonedVersion(
  call: HostingCall,
  sourceVersion: string,
  exclude: readonly string[],
): Promise<string> {
  let operation = asOperation(await requestJson(
    call,
    'POST',
    `${HOSTING_API}/sites/${call.siteId}/versions:clone`,
    'Hosting clone',
    {
      sourceVersion,
      finalize: false,
      exclude: { regexes: exclude },
    },
  ));
  for (let attempt = 0; attempt < CLONE_POLLS; attempt += 1) {
    if (operation.done) return versionFromOperation(operation);
    if (!operation.name) throw new Error('Hosting clone did not return an operation name');
    if (attempt > 0) await call.wait(CLONE_POLL_MS);
    operation = asOperation(await requestJson(
      call,
      'GET',
      operationUrl(operation.name),
      'Hosting clone',
    ));
  }
  if (operation.done) return versionFromOperation(operation);
  throw new Error('Hosting clone did not finish');
}

async function uploadFile(call: HostingCall, uploadUrl: string, file: GzippedFile): Promise<void> {
  const upload = await hostingRequest(
    call,
    'POST',
    `${uploadUrl}/${file.hash}`,
    file.body,
    'application/octet-stream',
  );
  if (!upload.ok) {
    const detail = await upload.text();
    throw new Error(`File upload returned ${upload.status}: ${detail.slice(0, 500)}`);
  }
}

/** Lists the files on the version, and uploads each one Hosting does not have yet. */
async function populateFiles(
  call: HostingCall,
  versionName: string,
  files: readonly GzippedFile[],
): Promise<void> {
  const byHash = new Map(files.map((file) => [file.hash, file]));
  const uploaded = new Set<string>();
  for (const batch of batches(files, POPULATE_BATCH)) {
    const plan = uploadPlan(await requestJson(
      call,
      'POST',
      `${HOSTING_API}/${versionName}:populateFiles`,
      'populateFiles',
      { files: Object.fromEntries(batch.map((file) => [file.path, file.hash])) },
    ));
    const unknown = plan.hashes.filter((hash) => !byHash.has(hash));
    if (unknown.length > 0) {
      throw new Error(`Hosting asked for an unexpected file hash: ${unknown.join(', ')}`);
    }
    const pending = [...new Set(plan.hashes)].filter((hash) => !uploaded.has(hash));
    await mapLimit(pending, UPLOAD_CONCURRENCY, async (hash) => {
      const file = byHash.get(hash);
      if (!file) return;
      await uploadFile(call, plan.uploadUrl, file);
      uploaded.add(hash);
    });
  }
}

/**
 * Puts the files onto a clone of the live version, without the paths that
 * `exclude` names, and releases that clone.
 */
export async function publishFiles(input: PublishFilesInput): Promise<void> {
  const call: HostingCall = {
    siteId: input.siteId,
    fetchImpl: input.fetchImpl ?? fetch,
    getAccessToken: input.getAccessToken,
    wait: input.wait ?? delay,
  };
  const channel = await requestJson(
    call,
    'GET',
    `${HOSTING_API}/sites/${call.siteId}/channels/live`,
    'Live channel',
  );
  const versionName = await clonedVersion(call, liveVersionName(channel), input.exclude);
  await populateFiles(call, versionName, input.files.map(gzipFile));
  await requestJson(
    call,
    'PATCH',
    `${HOSTING_API}/${versionName}?updateMask=status`,
    'Finalize version',
    { status: 'FINALIZED' },
  );
  await requestJson(
    call,
    'POST',
    `${HOSTING_API}/sites/${call.siteId}/channels/live/releases?versionName=${encodeURIComponent(versionName)}`,
    'Hosting release',
    {},
  );
}

export type { HostedFile, PublishFilesInput };
