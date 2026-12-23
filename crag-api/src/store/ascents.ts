import { ascentTypesFor, type AscentView, type AscentWrite } from '@crag-to-all/shared-crag';
import type {
  AscentDocument,
  AscentRouteSnapshot,
  BSON,
  Db,
  SectorDocument,
  WithId,
} from '@crag-to-all/shared-firebase';
import { alreadyExists, badRequest, notFound } from '../http/errors';
import { ascentsCol, cragsCol, now } from './collections';
import { toAscentView } from './convertors';
import { resolveRoutes, type ReadableRoute } from './routeRefs';

/** The explorer's "no grade". Given as a grade opinion, it is none. */
const UNKNOWN_GRADE = '?';

/** Where an ascent's route is, and what it was at the last save. */
type RouteFields = Pick<AscentDocument, 'cragId' | 'routeId' | 'routeExternalId' | 'route'>;

/** What the climber says about the climb. */
type ClimbFields = Pick<AscentDocument, 'date' | 'type' | 'tries' | 'gradeOpinion' | 'rating' | 'comment'>;

/** Ascents of a crag that name the same route id and upstream id. */
interface AscentCountGroup {
  _id: { routeId: string; routeExternalId?: string };
  count: number;
}

function liveRouteFields(found: ReadableRoute): RouteFields {
  const { route } = found;
  const snapshot: AscentRouteSnapshot = {
    name: route.name,
    grade: route.grade,
    ...(route.type ? { type: route.type } : {}),
    sectorName: found.sectorName,
    cragName: found.cragName,
  };
  return {
    cragId: found.cragId,
    routeId: route.id,
    ...(route.externalId ? { routeExternalId: route.externalId } : {}),
    route: snapshot,
  };
}

function storedRouteFields(doc: AscentDocument): RouteFields {
  return {
    cragId: doc.cragId,
    routeId: doc.routeId,
    ...(doc.routeExternalId !== undefined ? { routeExternalId: doc.routeExternalId } : {}),
    route: doc.route,
  };
}

/**
 * The grade the climber gave, also when it is the route's grade. Undefined
 * when they gave none, or `?`: then the ascent stores no grade.
 */
function givenGradeOpinion(input: AscentWrite): string | undefined {
  const felt = input.gradeOpinion;
  return felt && felt !== UNKNOWN_GRADE ? felt : undefined;
}

/** Fields left out are not stored, never stored as null. */
function climbFields(input: AscentWrite, route: AscentRouteSnapshot): ClimbFields {
  if (!ascentTypesFor(route.type).includes(input.type)) {
    throw badRequest(`type: ${input.type} is not possible on a ${route.type} route`);
  }
  const gradeOpinion = givenGradeOpinion(input);
  return {
    date: input.date,
    type: input.type,
    ...(input.tries !== undefined ? { tries: input.tries } : {}),
    ...(gradeOpinion !== undefined ? { gradeOpinion } : {}),
    ...(input.rating !== undefined ? { rating: input.rating } : {}),
    ...(input.comment !== undefined ? { comment: input.comment } : {}),
  };
}

/**
 * A climber logs a route at most once a day. The route is matched by its id,
 * or by its upstream id in the same crag, so an ascent saved under the
 * route's old id counts too. `exceptId` is the ascent being replaced.
 */
async function requireFreeDay(
  db: Db,
  uid: string,
  route: RouteFields,
  date: string,
  exceptId?: BSON.ObjectId,
): Promise<void> {
  const taken = await ascentsCol(db).findOne(
    {
      uid,
      date,
      ...(exceptId ? { _id: { $ne: exceptId } } : {}),
      $or: [
        { routeId: route.routeId },
        ...(route.routeExternalId !== undefined
          ? [{ cragId: route.cragId, routeExternalId: route.routeExternalId }]
          : []),
      ],
    },
    { projection: { _id: 1 } },
  );
  if (taken) throw alreadyExists(`You already logged this route on ${date}.`);
}

async function cragNames(db: Db, cragIds: readonly string[]): Promise<Map<string, string>> {
  if (cragIds.length === 0) return new Map();
  const docs = await cragsCol(db)
    .find({ _id: { $in: [...new Set(cragIds)] } }, { projection: { name: 1 } })
    .toArray();
  return new Map(docs.map((doc) => [doc._id, doc.name]));
}

/** Views with each route and crag name as they are now. */
export async function toAscentViews(
  db: Db,
  docs: ReadonlyArray<WithId<AscentDocument>>,
): Promise<AscentView[]> {
  const routes = await resolveRoutes(db, docs);
  const cragIdOf = (doc: AscentDocument) => routes.get(doc.routeId)?.cragId ?? doc.cragId;
  const names = await cragNames(db, docs.map(cragIdOf));
  return docs.map((doc) => toAscentView(doc, routes.get(doc.routeId), names.get(cragIdOf(doc))));
}

export async function insertAscent(
  db: Db,
  uid: string,
  found: ReadableRoute,
  input: AscentWrite,
): Promise<WithId<AscentDocument>> {
  const route = liveRouteFields(found);
  const climb = climbFields(input, route.route);
  await requireFreeDay(db, uid, route, climb.date);
  const timestamp = now();
  const doc: AscentDocument = {
    uid,
    ...route,
    ...climb,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const { insertedId } = await ascentsCol(db).insertOne(doc);
  return { ...doc, _id: insertedId };
}

/**
 * Replaces what the climber wrote. The route stays: when it is found now, the
 * ascent takes its current id and snapshot, else it keeps the stored ones.
 * Another user's ascent is not found. Moving it to a day that already has an
 * ascent of the route is refused.
 */
export async function replaceAscent(
  db: Db,
  uid: string,
  ascentId: BSON.ObjectId,
  input: AscentWrite,
): Promise<WithId<AscentDocument>> {
  const existing = await ascentsCol(db).findOne({ _id: ascentId, uid });
  if (!existing) throw notFound('ascent');
  const live = (await resolveRoutes(db, [existing])).get(existing.routeId);
  let route = storedRouteFields(existing);
  if (live) {
    const cragName = (await cragNames(db, [live.cragId])).get(live.cragId) ?? existing.route.cragName;
    route = liveRouteFields({ ...live, cragName });
  }
  const climb = climbFields(input, route.route);
  await requireFreeDay(db, uid, route, climb.date, ascentId);
  const doc: AscentDocument = {
    uid,
    ...route,
    ...climb,
    createdAt: existing.createdAt,
    updatedAt: now(),
  };
  const replaced = await ascentsCol(db).findOneAndReplace(
    { _id: ascentId, uid },
    doc,
    { returnDocument: 'after' },
  );
  if (!replaced) throw notFound('ascent');
  return replaced;
}

export async function findAscent(db: Db, ascentId: BSON.ObjectId): Promise<WithId<AscentDocument>> {
  const doc = await ascentsCol(db).findOne({ _id: ascentId });
  if (!doc) throw notFound('ascent');
  return doc;
}

export async function deleteAscent(db: Db, ascentId: BSON.ObjectId): Promise<void> {
  const { deletedCount } = await ascentsCol(db).deleteOne({ _id: ascentId });
  if (deletedCount === 0) throw notFound('ascent');
}

/** Newest day first. Ascents of one day, the latest saved first. */
export async function listUserAscents(db: Db, uid: string): Promise<Array<WithId<AscentDocument>>> {
  return ascentsCol(db).find({ uid }).sort({ date: -1, createdAt: -1 }).toArray();
}

/**
 * Ascents of each route of these sectors of one crag, keyed by route id. An
 * ascent counts for the route with its route id, or, when the crag has no
 * route with that id, for the route with its upstream id, as `resolveRoutes`
 * finds it. A route with no ascents is left out.
 */
export async function routeAscentCounts(
  db: Db,
  cragId: string,
  sectors: readonly SectorDocument[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const routes = sectors.flatMap((sector) => sector.routes);
  if (routes.length === 0) return counts;
  const ids = new Set(routes.map((route) => route.id));
  const idByExternalId = new Map(
    routes.flatMap((route) => (route.externalId ? [[route.externalId, route.id] as const] : [])),
  );
  const groups = await ascentsCol(db)
    .aggregate<AscentCountGroup>([
      { $match: { cragId } },
      {
        $group: {
          _id: { routeId: '$routeId', routeExternalId: '$routeExternalId' },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();
  for (const { _id, count } of groups) {
    const routeId = ids.has(_id.routeId)
      ? _id.routeId
      : _id.routeExternalId !== undefined ? idByExternalId.get(_id.routeExternalId) : undefined;
    if (routeId !== undefined) counts.set(routeId, (counts.get(routeId) ?? 0) + count);
  }
  return counts;
}
