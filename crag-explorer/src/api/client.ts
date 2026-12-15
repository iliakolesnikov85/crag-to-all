import type { CragMemberRole } from '@crag-to-all/shared-crag';
import { CRAG_IMAGE_TYPES } from '../types';
import type {
  Crag,
  CragData,
  CragImage,
  CragMapMarker,
  CragSource,
  DescriptionSection,
  Image,
  LatLng,
  Route,
  Sector,
} from '../types';
import { ApiError, VERSION_CONFLICT_CODE, readRequestId } from './apiError';
import { apiUrl } from './apiUrl';
import { getAccessToken } from './auth';

const CRAGS_PATH = '/api/crags';
/** Pause before the one retry of a read whose connection failed. */
const CONNECTION_RETRY_DELAY_MS = 1000;

function cragDocumentPath(cragId: string): string {
  return `${CRAGS_PATH}/${encodeURIComponent(cragId)}`;
}

/** The body's message, or `fallback`, and its `error` code. */
async function readErrorBody(
  response: Response,
  fallback: string,
  conflictMessage = 'This crag was updated somewhere else. Reload the page and try again.',
): Promise<{ message: string; code: string | null }> {
  try {
    const body = (await response.json()) as { message?: unknown; error?: unknown };
    const code = typeof body.error === 'string' ? body.error : null;
    if (typeof body.message === 'string' && body.message.trim()) {
      return { message: body.message, code };
    }
    if (code === VERSION_CONFLICT_CODE) {
      return { message: conflictMessage, code };
    }
    return { message: fallback, code };
  } catch (error) {
    console.warn('Could not read API error response:', error);
  }
  return { message: fallback, code: null };
}

function failedResponse(response: Response, message: string): ApiError {
  return new ApiError(message, response.status, readRequestId(response));
}

function isSectorGeo(geo: unknown): geo is LatLng | null {
  if (geo === null) return true;
  if (!geo || typeof geo !== 'object') return false;
  const point = geo as Partial<LatLng>;
  return typeof point.lat === 'number' && typeof point.lon === 'number';
}

function isMemberRole(role: unknown): role is CragMemberRole {
  return role === 'owner' || role === 'admin';
}

function readNullableString(value: unknown, failure: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new Error(failure);
  }
  return value;
}

function readCragMember(value: unknown): CragMember {
  if (!value || typeof value !== 'object') {
    throw new Error('Crag members returned an unexpected response');
  }
  const row = value as { userId?: unknown; role?: unknown; email?: unknown; name?: unknown };
  if (typeof row.userId !== 'string' || !isMemberRole(row.role)) {
    throw new Error('Crag members returned an unexpected response');
  }
  return {
    userId: row.userId,
    role: row.role,
    email: readNullableString(row.email, 'Crag members returned an unexpected response'),
    name: readNullableString(row.name, 'Crag members returned an unexpected response'),
  };
}

function readVerifiedAccount(value: unknown): VerifiedAccount {
  if (!value || typeof value !== 'object') {
    throw new Error('Account lookup returned an unexpected response');
  }
  const account = value as { uid?: unknown; email?: unknown; name?: unknown };
  if (typeof account.uid !== 'string' || typeof account.email !== 'string') {
    throw new Error('Account lookup returned an unexpected response');
  }
  return {
    uid: account.uid,
    email: account.email,
    name: readNullableString(account.name, 'Account lookup returned an unexpected response'),
  };
}

function isCragMapMarker(value: unknown): value is CragMapMarker {
  if (!value || typeof value !== 'object') return false;
  const marker = value as Partial<CragMapMarker>;
  const geo = marker.geo;
  return typeof marker.type === 'string'
    && typeof marker.info === 'string'
    && geo != null
    && typeof geo.lat === 'number'
    && typeof geo.lon === 'number';
}

function isCragImage(value: unknown): value is CragImage {
  if (!value || typeof value !== 'object') return false;
  const image = value as Partial<CragImage>;
  return typeof image.imageFile === 'string'
    && (image.type === undefined || CRAG_IMAGE_TYPES.includes(image.type));
}

/** Posts `file` as the multipart field `image` and returns the stored `imageFile`. */
async function uploadImageFile(path: string, file: File): Promise<string> {
  const body = new FormData();
  body.append('image', file);
  const response = await apiFetch(path, {
    method: 'POST',
    body,
  });
  if (!response.ok) {
    throw await readApiError(response, `Failed to upload image (${response.status})`);
  }
  const uploaded = (await response.json()) as { imageFile?: unknown };
  if (typeof uploaded.imageFile !== 'string' || !uploaded.imageFile.trim()) {
    throw new Error('Image upload returned an unexpected response');
  }
  return uploaded.imageFile;
}

function indexHttpMessage(status: number): string {
  if (status === 401) {
    return 'Sign-in was rejected. Log out and log in again.';
  }
  return `Could not load the crag list (${status}).`;
}

async function readSectorResponse(response: Response): Promise<Sector> {
  const body = (await response.json()) as Partial<Sector>;
  if (
    typeof body.id !== 'string'
    || typeof body.name !== 'string'
    || typeof body.version !== 'number'
    || !isSectorGeo(body.geo)
  ) {
    throw new Error('Sector save returned an unexpected response');
  }
  return body as Sector;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

/**
 * Reads the sign-in token, but gives up when `signal` aborts. Firebase refreshes
 * an expired token over the network, so on a weak signal the wait can outlast
 * the caller's timeout before `fetch` even starts.
 */
async function readTokenUntilAborted(
  signal: AbortSignal | null | undefined,
): Promise<string | null> {
  if (!signal) return getAccessToken();
  if (signal.aborted) throw abortReason(signal);

  let onAbort = (): void => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([getAccessToken(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Waits `ms`, or rejects with the abort reason as soon as `signal` aborts. */
function pauseUntilAborted(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      if (signal) reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * apiFetch for a read, sent once more after a short pause when the connection
 * fails. fetch rejects with a TypeError then, for example when a phone moves
 * between Wi-Fi and mobile data mid-request. An abort, a timeout, or an error
 * status is not retried. Never use it for a write: the server may already have
 * applied it.
 */
async function apiGetWithOneRetry(path: string, init: RequestInit): Promise<Response> {
  try {
    return await apiFetch(path, init);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    console.warn(`Connection failed for ${path}, retrying once:`, error);
    await pauseUntilAborted(CONNECTION_RETRY_DELAY_MS, init.signal);
    return apiFetch(path, init);
  }
}

/**
 * A read that gives up when the sign-in token and the response headers take
 * longer than `timeoutMs`, the retry after a dropped connection included. The
 * timer stops once the headers arrive, so a body that downloads slowly but
 * steadily is never cut off. Replaces `init.signal`.
 */
async function apiFetchWithHeadersTimeout(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The server took too long to answer.', 'TimeoutError'));
  }, timeoutMs);
  try {
    return await apiGetWithOneRetry(path, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface CragContentPatch {
  description?: DescriptionSection[];
  markers?: readonly CragMapMarker[];
  images?: readonly CragImage[];
}

export interface CragContentPatchResult {
  description?: DescriptionSection[];
  markers?: CragMapMarker[];
  images?: CragImage[];
  version: number;
}

export interface CragSettingsPatch {
  name?: string;
  published?: boolean;
  country?: string;
}

export interface CragSettingsPatchResult {
  name?: string;
  published?: boolean;
  country?: string;
  version: number;
}

export interface CragCreateInput {
  id: string;
  name: string;
  source: CragSource;
  country: string;
  externalId?: string;
}

export interface SectorPatch {
  name?: string;
  geo?: LatLng;
  season?: string | null;
  approachTime?: string | null;
  altitude?: string | null;
  orientation?: string | null;
  timeInSun?: string | null;
  routes?: Route[];
  /**
   * Full replacement of the sector's topo images, in display order.
   * The server drops route image refs for a file that no longer appears here.
   */
  images?: Image[];
}

export interface CreateSectorInput {
  name: string;
  geo: LatLng;
  images?: Array<{ imageFile: string }>;
}

export interface CragMember {
  userId: string;
  role: CragMemberRole;
  email: string | null;
  name: string | null;
}

export interface VerifiedAccount {
  uid: string;
  email: string;
  name: string | null;
}

export function getCragsApiUrl(): string {
  return apiUrl(CRAGS_PATH);
}

export function getCragApiUrl(cragId: string): string {
  return apiUrl(cragDocumentPath(cragId));
}

export function getCragGpxUrl(cragId: string): string {
  return apiUrl(`${cragDocumentPath(cragId)}/gpx`);
}

/** The catalog endpoint answered with an error status. The network was reached. */
export class IndexHttpError extends ApiError {
  constructor(status: number, requestId: string | null = null) {
    super(indexHttpMessage(status), status, requestId);
    this.name = 'IndexHttpError';
  }
}

/** An `ApiError` with the body's message, or `fallback`. */
export async function readApiError(
  response: Response,
  fallback: string,
  conflictMessage?: string,
): Promise<ApiError> {
  const { message, code } = await readErrorBody(response, fallback, conflictMessage);
  return new ApiError(message, response.status, readRequestId(response), code);
}

/**
 * Shared fetch. Sends Authorization only when a management token is available.
 * `init.signal` covers the wait for the token as well as the request.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await readTokenUntilAborted(init.signal);
  const url = apiUrl(path);
  if (!token) {
    return fetch(url, init);
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}

/** Retries once after a dropped connection. */
export async function listCrags(init: RequestInit = {}): Promise<Crag[]> {
  const response = await apiGetWithOneRetry(CRAGS_PATH, init);
  if (!response.ok) {
    throw new IndexHttpError(response.status, readRequestId(response));
  }
  return response.json() as Promise<Crag[]>;
}

/**
 * Retries once after a dropped connection. `headersTimeoutMs` limits only the
 * wait for the token and the response headers, that retry included, and
 * replaces `init.signal`. Reading the body has no time limit.
 */
export async function getCrag(
  cragId: string,
  init: RequestInit = {},
  options: { headersTimeoutMs?: number } = {},
): Promise<CragData> {
  const path = cragDocumentPath(cragId);
  const response = options.headersTimeoutMs === undefined
    ? await apiGetWithOneRetry(path, init)
    : await apiFetchWithHeadersTimeout(path, init, options.headersTimeoutMs);
  if (!response.ok) {
    throw failedResponse(response, `Failed to fetch crag data (${response.status})`);
  }
  return response.json() as Promise<CragData>;
}

/**
 * Hash of what an offline pack of this crag shows. Much smaller than the crag.
 * The retry and `headersTimeoutMs` work as in `getCrag`.
 */
export async function getCragContentHash(
  cragId: string,
  init: RequestInit = {},
  options: { headersTimeoutMs?: number } = {},
): Promise<string> {
  const path = `${cragDocumentPath(cragId)}/content-hash`;
  const response = options.headersTimeoutMs === undefined
    ? await apiGetWithOneRetry(path, init)
    : await apiFetchWithHeadersTimeout(path, init, options.headersTimeoutMs);
  if (!response.ok) {
    throw failedResponse(response, `Failed to fetch crag content hash (${response.status})`);
  }
  const body = (await response.json()) as { contentHash?: unknown };
  if (typeof body.contentHash !== 'string') {
    throw new Error('Crag content hash returned an unexpected response');
  }
  return body.contentHash;
}

/** The crag as a GPX file. Sends the sign-in token, so members can export a hidden crag. */
export async function getCragGpx(cragId: string): Promise<Blob> {
  const response = await apiFetch(`${cragDocumentPath(cragId)}/gpx`);
  if (!response.ok) {
    throw failedResponse(response, `Failed to fetch crag GPX (${response.status})`);
  }
  return response.blob();
}

export async function patchCrag(
  cragId: string,
  version: number,
  patch: CragContentPatch,
): Promise<CragContentPatchResult> {
  const response = await apiFetch(cragDocumentPath(cragId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, ...patch }),
  });
  if (!response.ok) {
    throw await readApiError(response, `Failed to save crag (${response.status})`);
  }
  const body = (await response.json()) as {
    description?: unknown;
    markers?: unknown;
    images?: unknown;
    version?: unknown;
  };
  if (typeof body.version !== 'number') {
    throw new Error('Crag save returned an unexpected response');
  }
  const saved: CragContentPatchResult = { version: body.version };
  if (patch.description !== undefined) {
    if (!Array.isArray(body.description)) {
      throw new Error('Crag save returned an unexpected response');
    }
    saved.description = body.description as DescriptionSection[];
  }
  if (patch.markers !== undefined) {
    if (!Array.isArray(body.markers) || !body.markers.every(isCragMapMarker)) {
      throw new Error('Crag save returned an unexpected response');
    }
    saved.markers = body.markers;
  }
  if (patch.images !== undefined) {
    if (!Array.isArray(body.images) || !body.images.every(isCragImage)) {
      throw new Error('Crag save returned an unexpected response');
    }
    saved.images = body.images;
  }
  return saved;
}

export async function patchCragSettings(
  cragId: string,
  version: number,
  patch: CragSettingsPatch,
): Promise<CragSettingsPatchResult> {
  const response = await apiFetch(`${cragDocumentPath(cragId)}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, ...patch }),
  });
  if (!response.ok) {
    throw await readApiError(response, `Failed to save crag (${response.status})`);
  }
  const body = (await response.json()) as {
    cragName?: unknown;
    published?: unknown;
    country?: unknown;
    version?: unknown;
  };
  if (typeof body.version !== 'number') {
    throw new Error('Crag save returned an unexpected response');
  }
  const saved: CragSettingsPatchResult = { version: body.version };
  if (patch.name !== undefined) {
    if (typeof body.cragName !== 'string') {
      throw new Error('Crag save returned an unexpected response');
    }
    saved.name = body.cragName;
  }
  if (patch.published !== undefined) {
    if (typeof body.published !== 'boolean') {
      throw new Error('Crag save returned an unexpected response');
    }
    saved.published = body.published;
  }
  if (patch.country !== undefined) {
    if (typeof body.country !== 'string') {
      throw new Error('Crag save returned an unexpected response');
    }
    saved.country = body.country;
  }
  return saved;
}

export async function createCrag(input: CragCreateInput): Promise<void> {
  const response = await apiFetch(CRAGS_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await readApiError(response, `Failed to create crag (${response.status})`);
  }
}

export async function deleteCrag(cragId: string): Promise<void> {
  const response = await apiFetch(cragDocumentPath(cragId), { method: 'DELETE' });
  if (!response.ok) {
    throw await readApiError(response, `Failed to delete crag (${response.status})`);
  }
}

export async function patchSector(
  cragId: string,
  sectorId: string,
  version: number,
  patch: SectorPatch,
): Promise<Sector> {
  const response = await apiFetch(
    `${cragDocumentPath(cragId)}/sectors/${encodeURIComponent(sectorId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, ...patch }),
    },
  );
  if (!response.ok) {
    throw await readApiError(
      response,
      `Failed to save sector (${response.status})`,
      'This sector was updated somewhere else. Reload the page and try again.',
    );
  }
  return readSectorResponse(response);
}

export async function uploadCragImage(
  cragId: string,
  file: File,
): Promise<{ imageFile: string }> {
  return { imageFile: await uploadImageFile(`${cragDocumentPath(cragId)}/images`, file) };
}

/**
 * Stores a gallery photo. crag-api saves a resized copy and a thumbnail, and
 * returns the name of both. Add it to the crag with `patchCrag({ images })`.
 */
export async function uploadCragGalleryImage(
  cragId: string,
  file: File,
): Promise<{ imageFile: string }> {
  return { imageFile: await uploadImageFile(`${cragDocumentPath(cragId)}/gallery`, file) };
}

export async function createSector(
  cragId: string,
  sector: CreateSectorInput,
): Promise<Sector> {
  const response = await apiFetch(`${cragDocumentPath(cragId)}/sectors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sector),
  });
  if (!response.ok) {
    throw await readApiError(response, `Failed to create sector (${response.status})`);
  }
  return readSectorResponse(response);
}

export async function listCragMembers(cragId: string): Promise<CragMember[]> {
  const response = await apiFetch(`${cragDocumentPath(cragId)}/members`);
  if (!response.ok) {
    throw await readApiError(response, `Failed to load crag members (${response.status})`);
  }
  const body = (await response.json()) as unknown;
  if (!Array.isArray(body)) {
    throw new Error('Crag members returned an unexpected response');
  }
  return body.map(readCragMember);
}

export async function lookupVerifiedAccount(cragId: string, email: string): Promise<VerifiedAccount> {
  const params = new URLSearchParams({ email: email.trim() });
  const response = await apiFetch(`${cragDocumentPath(cragId)}/accounts?${params.toString()}`);
  if (!response.ok) {
    throw await readApiError(response, `Failed to look up that email (${response.status})`);
  }
  return readVerifiedAccount(await response.json());
}

export async function upsertCragMember(
  cragId: string,
  userId: string,
  role: CragMemberRole,
): Promise<void> {
  const response = await apiFetch(
    `${cragDocumentPath(cragId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    },
  );
  if (!response.ok) {
    throw await readApiError(response, `Failed to save crag member (${response.status})`);
  }
}

export async function deleteCragMember(cragId: string, userId: string): Promise<void> {
  const response = await apiFetch(
    `${cragDocumentPath(cragId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
  if (!response.ok) {
    throw await readApiError(response, `Failed to remove crag member (${response.status})`);
  }
}

/** Deletes the sector only if it is still at `version`. */
export async function deleteSector(cragId: string, sectorId: string, version: number): Promise<void> {
  const params = new URLSearchParams({ version: String(version) });
  const response = await apiFetch(
    `${cragDocumentPath(cragId)}/sectors/${encodeURIComponent(sectorId)}?${params.toString()}`,
    { method: 'DELETE' },
  );
  if (!response.ok) {
    throw await readApiError(
      response,
      `Failed to delete sector (${response.status})`,
      'Someone else changed this sector. The page now shows their changes. Check them and delete it again.',
    );
  }
}
