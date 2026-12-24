import {
  findTitleImage,
  type ActivityItem,
  type ActivityRouteView,
  type ActivityUser,
  type AscentRouteView,
  type AscentView,
  type Crag,
  type CragData,
  type Route,
  type RouteCommentView,
  type RouteFeedItem,
  type Sector,
} from '@crag-to-all/shared-crag';
import type {
  AscentDocument,
  CragDocument,
  RouteCommentDocument,
  SectorDocument,
  StoredRoute,
  WithId,
} from '@crag-to-all/shared-firebase';
import type { CragResponse, SectorWriteInput } from '../types';
import type { ActivityDocument } from './activity';
import type { RouteFeedDocument } from './routeFeed';
import type { ResolvedRoute } from './routeRefs';

/** Long enough for the homepage line clamp to ellipsize, short enough for the catalog. */
const DESCRIPTION_EXCERPT_MAX = 400;

function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

function descriptionExcerpt(sections: CragDocument['description']): string | undefined {
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      const text = plainText(paragraph);
      if (text) return text.slice(0, DESCRIPTION_EXCERPT_MAX);
    }
  }
  return undefined;
}

/** With counts, every route gets an `ascentCount`, 0 included. */
function toPublicRoute(route: StoredRoute, ascentCounts?: ReadonlyMap<string, number>): Route {
  const { externalId: _externalId, ...rest } = route;
  if (!ascentCounts) return rest;
  return { ...rest, ascentCount: ascentCounts.get(route.id) ?? 0 };
}

/** The route as it is now, or the ascent's snapshot of it when it is gone. */
function ascentRouteView(
  doc: AscentDocument,
  live: ResolvedRoute | undefined,
  cragName: string | undefined,
): AscentRouteView {
  if (!live) {
    return {
      id: null,
      name: doc.route.name,
      grade: doc.route.grade,
      ...(doc.route.type ? { type: doc.route.type } : {}),
      sectorId: null,
      sectorName: doc.route.sectorName,
      cragId: doc.cragId,
      cragName: cragName ?? doc.route.cragName,
    };
  }
  const topoImageFile = live.route.images?.[0]?.imageFile;
  return {
    id: live.route.id,
    name: live.route.name,
    grade: live.route.grade,
    ...(live.route.type ? { type: live.route.type } : {}),
    sectorId: live.sectorId,
    sectorName: live.sectorName,
    cragId: live.cragId,
    cragName: cragName ?? doc.route.cragName,
    ...(topoImageFile ? { topoImageFile } : {}),
  };
}

/**
 * The route as it is now. When it is gone, an ascent's snapshot of it, or for
 * a comment, which keeps none, only its crag.
 */
function activityRouteView(
  doc: ActivityDocument,
  live: ResolvedRoute | undefined,
  cragName: string | undefined,
): ActivityRouteView {
  if (live) {
    return {
      id: live.route.id,
      name: live.route.name,
      sectorName: live.sectorName,
      cragId: live.cragId,
      cragName: cragName ?? (doc.kind === 'ascent' ? doc.route.cragName : null),
    };
  }
  const snapshot = doc.kind === 'ascent' ? doc.route : undefined;
  return {
    id: null,
    name: snapshot?.name ?? null,
    sectorName: snapshot?.sectorName ?? null,
    cragId: doc.cragId,
    cragName: cragName ?? snapshot?.cragName ?? null,
  };
}

export function toCrag(doc: CragDocument, sectorCount: number, includeExternalId = false): Crag {
  const description = descriptionExcerpt(doc.description);
  const titleImage = findTitleImage(doc.images)?.imageFile;
  return {
    id: doc._id,
    cragName: doc.name,
    source: doc.source,
    sectorCount,
    published: doc.published !== false,
    ...(doc.country ? { country: doc.country } : {}),
    updatedAt: doc.updatedAt.toISOString(),
    version: doc.version,
    ...(description ? { description } : {}),
    ...(includeExternalId && doc.externalId ? { externalId: doc.externalId } : {}),
    ...(doc.routeStats ? { routeStats: doc.routeStats } : {}),
    ...(titleImage ? { titleImage } : {}),
  };
}

export function toCragResponse(doc: CragDocument): CragResponse {
  return {
    id: doc._id,
    cragName: doc.name,
    source: doc.source,
    protocolVersion: doc.protocolVersion,
    description: doc.description,
    trails: doc.trails,
    markers: doc.markers,
    images: doc.images ?? [],
    published: doc.published !== false,
    ...(doc.country ? { country: doc.country } : {}),
    ...(doc.opentopoTilePack ? { opentopoTilePack: doc.opentopoTilePack } : {}),
    version: doc.version,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** `ascentCounts` by route id, from `routeAscentCounts`. Writes and audit entries leave it out. */
export function toSector(doc: SectorDocument, ascentCounts?: ReadonlyMap<string, number>): Sector {
  return {
    id: doc._id,
    name: doc.name,
    geo: doc.geo,
    ...(doc.season !== undefined ? { season: doc.season } : {}),
    ...(doc.approachTime !== undefined ? { approachTime: doc.approachTime } : {}),
    ...(doc.altitude !== undefined ? { altitude: doc.altitude } : {}),
    ...(doc.orientation !== undefined ? { orientation: doc.orientation } : {}),
    ...(doc.timeInSun !== undefined ? { timeInSun: doc.timeInSun } : {}),
    routes: doc.routes.map((route) => toPublicRoute(route, ascentCounts)),
    images: doc.images,
    version: doc.version,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toCragData(
  crag: CragDocument,
  sectors: SectorDocument[],
  ascentCounts?: ReadonlyMap<string, number>,
): CragData {
  return {
    protocolVersion: crag.protocolVersion,
    name: crag.name,
    sectors: sectors.map((sector) => toSector(sector, ascentCounts)),
    description: crag.description,
    trails: crag.trails,
    markers: crag.markers,
    ...(crag.opentopoTilePack ? { opentopoTilePack: crag.opentopoTilePack } : {}),
    // Left out when empty, so a crag without photos keeps the content hash it
    // had before galleries existed and saved offline packs stay current.
    ...(crag.images?.length ? { images: crag.images } : {}),
    id: crag._id,
    source: crag.source,
    version: crag.version,
    updatedAt: crag.updatedAt.toISOString(),
  };
}

/** `live` is the route found now. `cragName` is its crag's current name. */
export function toAscentView(
  doc: WithId<AscentDocument>,
  live: ResolvedRoute | undefined,
  cragName: string | undefined,
): AscentView {
  return {
    id: doc._id.toHexString(),
    date: doc.date,
    type: doc.type,
    ...(doc.tries !== undefined ? { tries: doc.tries } : {}),
    ...(doc.gradeOpinion !== undefined ? { gradeOpinion: doc.gradeOpinion } : {}),
    ...(doc.rating !== undefined ? { rating: doc.rating } : {}),
    ...(doc.comment !== undefined ? { comment: doc.comment } : {}),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    route: ascentRouteView(doc, live, cragName),
  };
}

/** `routeId` is the route's id now, which may differ from the stored one. */
export function toRouteCommentView(
  doc: WithId<RouteCommentDocument>,
  routeId: string,
  authorName: string | null,
): RouteCommentView {
  return {
    id: doc._id.toHexString(),
    routeId,
    comment: doc.comment,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    author: { uid: doc.uid, name: authorName },
  };
}

/** `routeId` is the route's id now. `authorName` is the author's public name. */
export function toRouteFeedItem(
  doc: RouteFeedDocument,
  routeId: string,
  authorName: string | null,
): RouteFeedItem {
  if (doc.kind === 'comment') {
    return { kind: 'comment', ...toRouteCommentView(doc, routeId, authorName) };
  }
  return {
    kind: 'ascent',
    id: doc._id.toHexString(),
    date: doc.date,
    type: doc.type,
    ...(doc.tries !== undefined ? { tries: doc.tries } : {}),
    ...(doc.gradeOpinion !== undefined ? { gradeOpinion: doc.gradeOpinion } : {}),
    ...(doc.rating !== undefined ? { rating: doc.rating } : {}),
    ...(doc.comment !== undefined ? { comment: doc.comment } : {}),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    author: { uid: doc.uid, name: authorName },
  };
}

/** `live` is the route found now, and `cragName` the name of the crag it is in now. */
export function toActivityItem(
  doc: ActivityDocument,
  live: ResolvedRoute | undefined,
  cragName: string | undefined,
  author: ActivityUser,
): ActivityItem {
  const base = {
    id: doc._id.toHexString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    author,
    route: activityRouteView(doc, live, cragName),
  };
  if (doc.kind === 'comment') {
    return { kind: 'comment', ...base, comment: doc.comment };
  }
  return {
    kind: 'ascent',
    ...base,
    date: doc.date,
    type: doc.type,
    ...(doc.tries !== undefined ? { tries: doc.tries } : {}),
    ...(doc.gradeOpinion !== undefined ? { gradeOpinion: doc.gradeOpinion } : {}),
    ...(doc.rating !== undefined ? { rating: doc.rating } : {}),
    ...(doc.comment !== undefined ? { comment: doc.comment } : {}),
  };
}

export function sectorNameKey(name: string): string {
  return name.toLowerCase();
}

export function toSectorDocument(
  cragId: string,
  sectorId: string,
  sector: SectorWriteInput,
  order: number,
  version: number,
  updatedAt: Date,
): SectorDocument {
  const doc: SectorDocument = {
    _id: sectorId,
    cragId,
    name: sector.name,
    nameKey: sectorNameKey(sector.name),
    geo: sector.geo,
    routes: sector.routes,
    images: sector.images,
    order,
    version,
    updatedAt,
  };
  if (sector.season !== undefined) doc.season = sector.season;
  if (sector.approachTime !== undefined) doc.approachTime = sector.approachTime;
  if (sector.altitude !== undefined) doc.altitude = sector.altitude;
  if (sector.orientation !== undefined) doc.orientation = sector.orientation;
  if (sector.timeInSun !== undefined) doc.timeInSun = sector.timeInSun;
  return doc;
}
