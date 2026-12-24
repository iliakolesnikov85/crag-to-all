import type { Db, Filter, SectorDocument, StoredRoute } from '@crag-to-all/shared-firebase';
import { notFound } from '../http/errors';
import type { AuthCaller } from '../types';
import { canReadCrag } from './access';
import { cragsCol, sectorsCol } from './collections';

const SECTOR_ROUTES_PROJECTION = { cragId: 1, name: 1, routes: 1 } as const;

/** A ref that can be looked up by its route's upstream id. */
interface ExternalRouteRef {
  routeId: string;
  cragId: string;
  routeExternalId: string;
}

function hasExternalId(ref: RouteRef): ref is ExternalRouteRef {
  return ref.cragId !== undefined && ref.routeExternalId !== undefined;
}

/** Upstream ids are unique within a crag only. */
function externalKey(cragId: string, externalId: string): string {
  return `${cragId}\n${externalId}`;
}

function resolvedRoute(sector: SectorDocument, route: StoredRoute): ResolvedRoute {
  return { route, sectorId: sector._id, sectorName: sector.name, cragId: sector.cragId };
}

/** What an ascent or a comment keeps of its route. */
export interface RouteRef {
  routeId: string;
  cragId?: string;
  routeExternalId?: string;
}

/** A route as stored, and the sector that holds it now. */
export interface ResolvedRoute {
  route: StoredRoute;
  sectorId: string;
  sectorName: string;
  cragId: string;
}

/** A route that the caller may read, with its crag's name. */
export interface ReadableRoute extends ResolvedRoute {
  cragName: string;
}

/**
 * The routes these refs name now, keyed by each ref's `routeId`. A ref whose
 * route id is gone falls back to a route of the same crag with its upstream
 * id, which also finds a route that moved to another sector. A ref that
 * matches neither is left out.
 */
export async function resolveRoutes(
  db: Db,
  refs: readonly RouteRef[],
): Promise<Map<string, ResolvedRoute>> {
  const resolved = new Map<string, ResolvedRoute>();
  const ids = new Set(refs.map((ref) => ref.routeId));
  if (ids.size === 0) return resolved;
  const byId = await sectorsCol(db)
    .find({ 'routes.id': { $in: [...ids] } }, { projection: SECTOR_ROUTES_PROJECTION })
    .toArray();
  for (const sector of byId) {
    for (const route of sector.routes) {
      if (ids.has(route.id)) resolved.set(route.id, resolvedRoute(sector, route));
    }
  }

  const missing = refs.filter((ref) => !resolved.has(ref.routeId)).filter(hasExternalId);
  if (missing.length === 0) return resolved;
  const byExternalId = await sectorsCol(db)
    .find(
      {
        cragId: { $in: [...new Set(missing.map((ref) => ref.cragId))] },
        'routes.externalId': { $in: [...new Set(missing.map((ref) => ref.routeExternalId))] },
      },
      { projection: SECTOR_ROUTES_PROJECTION },
    )
    .toArray();
  const byKey = new Map<string, ResolvedRoute>();
  for (const sector of byExternalId) {
    for (const route of sector.routes) {
      if (route.externalId) byKey.set(externalKey(sector.cragId, route.externalId), resolvedRoute(sector, route));
    }
  }
  for (const ref of missing) {
    const match = byKey.get(externalKey(ref.cragId, ref.routeExternalId));
    if (match) resolved.set(ref.routeId, match);
  }
  return resolved;
}

/**
 * The ascents or comments of this route. One saved under an earlier id of the
 * route still belongs to it, matched by its upstream id in the same crag.
 */
export function routeRefFilter<T extends RouteRef>(found: ResolvedRoute): Filter<T> {
  const byId = { routeId: found.route.id };
  if (!found.route.externalId) return byId as Filter<T>;
  return {
    $or: [byId, { cragId: found.cragId, routeExternalId: found.route.externalId }],
  } as Filter<T>;
}

/** Current names of these crags by id. A crag that is gone is left out. */
export async function findCragNames(db: Db, cragIds: readonly string[]): Promise<Map<string, string>> {
  if (cragIds.length === 0) return new Map();
  const docs = await cragsCol(db)
    .find({ _id: { $in: [...new Set(cragIds)] } }, { projection: { name: 1 } })
    .toArray();
  return new Map(docs.map((doc) => [doc._id, doc.name]));
}

/** The route with this id now, or null. */
export async function findRoute(db: Db, routeId: string): Promise<ResolvedRoute | null> {
  return (await resolveRoutes(db, [{ routeId }])).get(routeId) ?? null;
}

/** A missing route, and a route of a hidden crag this caller cannot read, are both not found. */
export async function requireReadableRoute(
  db: Db,
  routeId: string,
  caller: AuthCaller | null,
): Promise<ReadableRoute> {
  const found = await findRoute(db, routeId);
  if (!found) throw notFound('route');
  const crag = await cragsCol(db).findOne(
    { _id: found.cragId },
    { projection: { name: 1, published: 1 } },
  );
  if (!crag || !(await canReadCrag(db, crag, caller))) throw notFound('route');
  return { ...found, cragName: crag.name };
}
