import { ASCENT_TYPES, type AscentView, type AscentWrite } from '@crag-to-all/shared-crag';
import { apiFetch, readApiError } from './client';

const MY_ASCENTS_PATH = '/api/me/ascents';
const UNEXPECTED_MESSAGE = 'The logbook returned an unexpected response';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAscentRoute(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (value.id === null || typeof value.id === 'string')
    && typeof value.name === 'string'
    && typeof value.cragId === 'string'
    && (value.topoImageFile === undefined || typeof value.topoImageFile === 'string');
}

/** Checks the fields the explorer reads. The rest are typed by shared-crag. */
function readAscentView(value: unknown): AscentView {
  if (
    isRecord(value)
    && typeof value.id === 'string'
    && typeof value.date === 'string'
    && ASCENT_TYPES.includes(value.type as AscentView['type'])
    && isAscentRoute(value.route)
  ) {
    return value as unknown as AscentView;
  }
  throw new Error(UNEXPECTED_MESSAGE);
}

function jsonInit(method: 'POST' | 'PUT', write: AscentWrite): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(write),
  };
}

/** Every ascent of the signed-in user, newest day first. */
export async function listMyAscents(init: RequestInit = {}): Promise<AscentView[]> {
  const response = await apiFetch(MY_ASCENTS_PATH, init);
  if (!response.ok) {
    throw await readApiError(response, `Failed to load your ascents (${response.status})`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.ascents)) throw new Error(UNEXPECTED_MESSAGE);
  return body.ascents.map(readAscentView);
}

export async function createAscent(routeId: string, write: AscentWrite): Promise<AscentView> {
  const response = await apiFetch(
    `/api/routes/${encodeURIComponent(routeId)}/ascents`,
    jsonInit('POST', write),
  );
  if (!response.ok) {
    throw await readApiError(response, `Failed to save the ascent (${response.status})`);
  }
  return readAscentView(await response.json());
}

export async function updateAscent(ascentId: string, write: AscentWrite): Promise<AscentView> {
  const response = await apiFetch(
    `/api/ascents/${encodeURIComponent(ascentId)}`,
    jsonInit('PUT', write),
  );
  if (!response.ok) {
    throw await readApiError(response, `Failed to save the ascent (${response.status})`);
  }
  return readAscentView(await response.json());
}

export async function deleteAscent(ascentId: string): Promise<void> {
  const response = await apiFetch(`/api/ascents/${encodeURIComponent(ascentId)}`, { method: 'DELETE' });
  if (!response.ok) {
    throw await readApiError(response, `Failed to delete the ascent (${response.status})`);
  }
}
