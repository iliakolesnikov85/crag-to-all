import { MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import type { CragContentPatch, CragSettingsPatch, SectorPatch } from '../../api/client';
import type { CragData, CragImage, Image, Route, RouteImage, Sector } from '../../types';
import {
  mergeFields,
  mergeIndexedList,
  mergeKeyedList,
  mergeValue,
  sameValue,
  type EditConflict,
  type MergeScope,
} from './threeWayMerge';

const SECTOR_DETAIL_FIELDS = ['season', 'approachTime', 'altitude', 'orientation', 'timeInSun'] as const;

const SECTOR_DETAIL_LABELS: Readonly<Record<(typeof SECTOR_DETAIL_FIELDS)[number], string>> = {
  season: 'season',
  approachTime: 'approach time',
  altitude: 'altitude',
  orientation: 'orientation',
  timeInSun: 'time in sun',
};

/** Route fields as people name them. Any other field keeps its own name. */
const ROUTE_FIELD_LABELS: Readonly<Record<string, string>> = {
  images: 'topo line',
  ratingVotes: 'rating',
  height: 'length',
};

const SETTINGS_SUBJECTS: Readonly<Record<keyof CragSettingsPatch, string>> = {
  name: 'the crag name',
  published: 'the published setting',
  country: 'the country',
};

function newScope(preferMine: boolean): MergeScope {
  return { preferMine, conflicts: [] };
}

function result<P>(scope: MergeScope, patch: P): RebaseResult<P> {
  return scope.conflicts.length > 0 ? { ok: false, conflicts: scope.conflicts } : { ok: true, patch };
}

function routeSubject(route: Route): string {
  return `the route "${route.name}"`;
}

function mergeRouteImages(
  base: readonly RouteImage[],
  mine: readonly RouteImage[],
  theirs: readonly RouteImage[],
  scope: MergeScope,
  conflict: EditConflict,
): RouteImage[] {
  return mergeKeyedList(base, mine, theirs, {
    scope,
    keyOf: (ref) => ref.imageFile,
    mergeItem: (b, m, t) => mergeFields(b, m, t, (bv, mv, tv) => mergeValue(bv, mv, tv, scope, conflict)),
    removedConflict: () => conflict,
    wholeConflict: conflict,
  });
}

function mergeRoute(base: Route, mine: Route, theirs: Route, scope: MergeScope): Route {
  const subject = routeSubject(base);
  return mergeFields(base, mine, theirs, (b, m, t, property) => {
    const conflict = { field: 'routes', subject, detail: ROUTE_FIELD_LABELS[property] ?? property };
    // crag-api copies the sector's name onto every route.
    if (property === 'sectorName') return t ?? m;
    // Counted from ascents when the crag is read, never edited or saved.
    if (property === 'ascentCount') return t;
    if (property === 'images') {
      return mergeRouteImages(
        (b ?? []) as RouteImage[],
        (m ?? []) as RouteImage[],
        (t ?? []) as RouteImage[],
        scope,
        conflict,
      );
    }
    return mergeValue(b, m, t, scope, conflict);
  });
}

/** The route without the fields crag-api fills in on a read, which `mergeRoute` takes from them. */
function editedRouteFields(route: Route): Partial<Route> {
  const { sectorName: _sectorName, ascentCount: _ascentCount, ...edited } = route;
  return edited;
}

/** No edit of the route: a new ascent count or sector name alone is none. */
function sameRouteEdit(route: Route, baseRoute: Route): boolean {
  return sameValue(editedRouteFields(route), editedRouteFields(baseRoute));
}

function mergeRoutes(
  base: readonly Route[],
  mine: readonly Route[],
  theirs: readonly Route[],
  scope: MergeScope,
): Route[] {
  return mergeKeyedList(base, mine, theirs, {
    scope,
    keyOf: (route) => route.id,
    mergeItem: (b, m, t) => mergeRoute(b, m, t, scope),
    sameItem: sameRouteEdit,
    // "deleted" when they deleted it. When I did, they changed it, which the conflict already says.
    removedConflict: (route, removedByMine) => ({
      field: 'routes',
      subject: routeSubject(route),
      ...(removedByMine ? {} : { detail: 'deleted' }),
    }),
    orderConflict: { field: 'routes', subject: 'the route order' },
    wholeConflict: { field: 'routes', subject: 'the routes' },
  });
}

/**
 * Numbers each topo's routes 0..n-1 again where two of them share a number,
 * as happens when both sides drew a new line on the same topo. Keeps their order.
 */
function renumberSharedTopoNumbers(routes: Route[]): Route[] {
  const files = new Set(routes.flatMap((route) => route.images.map((ref) => ref.imageFile)));
  let next = routes;
  for (const imageFile of files) {
    const drawn = next.flatMap((route, position) => route.images
      .filter((ref) => ref.imageFile === imageFile)
      .map((ref) => ({ position, routeIndex: ref.routeIndex })));
    if (new Set(drawn.map((item) => item.routeIndex)).size === drawn.length) continue;
    drawn.sort((a, b) => a.routeIndex - b.routeIndex || a.position - b.position);
    const numberAt = new Map(drawn.map((item, order) => [item.position, order]));
    next = next.map((route, position) => {
      const order = numberAt.get(position);
      if (order === undefined) return route;
      return {
        ...route,
        images: route.images.map((ref) => (ref.imageFile === imageFile ? { ...ref, routeIndex: order } : ref)),
      };
    });
  }
  return next;
}

/** Drops route links to topos the sector no longer has, then fixes shared topo numbers. */
function tidyRouteImages(routes: Route[], images: readonly Image[]): Route[] {
  const files = new Set(images.map((image) => image.imageFile));
  const linked = routes.map((route) => {
    const refs = route.images.filter((ref) => files.has(ref.imageFile));
    return refs.length === route.images.length ? route : { ...route, images: refs };
  });
  return renumberSharedTopoNumbers(linked);
}

function mergeTopoImages(
  base: readonly Image[],
  mine: readonly Image[],
  theirs: readonly Image[],
  scope: MergeScope,
): Image[] {
  const subject = 'the topo images';
  return mergeKeyedList(base, mine, theirs, {
    scope,
    keyOf: (image) => image.imageFile,
    mergeItem: (b, m, t) => mergeValue(b, m, t, scope, { field: 'images', subject }),
    removedConflict: () => ({ field: 'images', subject }),
    orderConflict: { field: 'images', subject, detail: 'order' },
    wholeConflict: { field: 'images', subject },
  });
}

/** At most one gallery photo is the cover. With two, mine wins or it is a conflict. */
function oneCover(images: CragImage[], mine: readonly CragImage[], scope: MergeScope): CragImage[] {
  if (images.filter((image) => image.type === 'title').length <= 1) return images;
  if (!scope.preferMine) {
    scope.conflicts.push({ field: 'images', subject: 'the photos', detail: 'cover' });
    return images;
  }
  const cover = mine.find((image) => image.type === 'title')?.imageFile;
  return images.map((image) => {
    if (image.type !== 'title' || image.imageFile === cover) return image;
    const plain = { ...image };
    delete plain.type;
    return plain;
  });
}

function mergeGallery(
  base: readonly CragImage[],
  mine: readonly CragImage[],
  theirs: readonly CragImage[],
  scope: MergeScope,
): CragImage[] {
  const subject = 'the photos';
  const merged = mergeKeyedList(base, mine, theirs, {
    scope,
    keyOf: (image) => image.imageFile,
    mergeItem: (b, m, t) => mergeFields(b, m, t, (bv, mv, tv) => (
      mergeValue(bv, mv, tv, scope, { field: 'images', subject, detail: 'cover' })
    )),
    removedConflict: () => ({ field: 'images', subject }),
    orderConflict: { field: 'images', subject, detail: 'order' },
    wholeConflict: { field: 'images', subject },
  });
  return oneCover(merged, mine, scope);
}

function joinSubjects(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What a crag content save starts from: the crag fields it can change, or those it changes. */
export type CragContentBase = Partial<Pick<CragData, 'description' | 'markers' | 'images'>>;

/** What a crag settings save starts from. */
export interface CragSettingsBase {
  name: string;
  published: boolean;
  country?: string;
}

export type RebaseResult<P> =
  | { ok: true; patch: P }
  | { ok: false; conflicts: EditConflict[] };

export interface RebaseOptions {
  /** Resolve conflicts with this save's values, after the person saw them reported. */
  preferMine?: boolean;
}

/**
 * Applies what `patch` changes on `base` to `latest`, the sector as it is now.
 * Routes merge one by one and field by field, topos by file.
 */
export function rebaseSectorPatch(
  base: Sector,
  patch: SectorPatch,
  latest: Sector,
  options: RebaseOptions = {},
): RebaseResult<SectorPatch> {
  const scope = newScope(options.preferMine === true);
  const next: SectorPatch = {};
  if (patch.name !== undefined) {
    next.name = mergeValue(base.name, patch.name, latest.name, scope, {
      field: 'name',
      subject: 'the sector name',
    });
  }
  if (patch.geo !== undefined) {
    const geo = mergeValue(base.geo, patch.geo, latest.geo, scope, {
      field: 'geo',
      subject: 'the sector location',
    });
    next.geo = geo ?? patch.geo;
  }
  for (const field of SECTOR_DETAIL_FIELDS) {
    const value = patch[field];
    if (value === undefined) continue;
    // `null` in a patch clears the field, which the sector then lacks.
    const merged = mergeValue(base[field], value ?? undefined, latest[field], scope, {
      field,
      subject: 'the sector details',
      detail: SECTOR_DETAIL_LABELS[field],
    });
    next[field] = merged ?? null;
  }
  if (patch.images !== undefined) {
    next.images = mergeTopoImages(base.images, patch.images, latest.images, scope);
  }
  if (patch.routes !== undefined) {
    const routes = mergeRoutes(base.routes, patch.routes, latest.routes, scope);
    next.routes = tidyRouteImages(routes, next.images ?? latest.images);
  }
  return result(scope, next);
}

/** Applies what `patch` changes on `base` to `latest`. Description sections merge by position. */
export function rebaseCragPatch(
  base: CragContentBase,
  patch: CragContentPatch,
  latest: CragContentBase,
  options: RebaseOptions = {},
): RebaseResult<CragContentPatch> {
  const scope = newScope(options.preferMine === true);
  const next: CragContentPatch = {};
  if (patch.description !== undefined) {
    const subject = 'the description';
    next.description = mergeIndexedList(base.description ?? [], patch.description, latest.description ?? [], {
      scope,
      mergeItem: (b, m, t) => mergeValue(b, m, t, scope, {
        field: 'description',
        subject: `the description section "${m.subheader}"`,
      }),
      wholeConflict: { field: 'description', subject },
    });
  }
  if (patch.markers !== undefined) {
    const subject = 'the map markers';
    next.markers = mergeIndexedList(base.markers ?? [], patch.markers, latest.markers ?? [], {
      scope,
      mergeItem: (b, m, t) => mergeValue(b, m, t, scope, { field: 'markers', subject }),
      wholeConflict: { field: 'markers', subject },
    });
  }
  if (patch.images !== undefined) {
    next.images = mergeGallery(base.images ?? [], patch.images, latest.images ?? [], scope);
    // Their photos and mine together do not fit. Saving again cannot fix it, so it is reported even then.
    if (next.images.length > MAX_CRAG_IMAGES) {
      scope.conflicts.push({ field: 'images', subject: 'the photos', detail: `over ${MAX_CRAG_IMAGES} in all` });
    }
  }
  return result(scope, next);
}

/** Applies what `patch` changes on `base` to `latest`, setting by setting. */
export function rebaseCragSettings(
  base: CragSettingsBase,
  patch: CragSettingsPatch,
  latest: CragSettingsBase,
  options: RebaseOptions = {},
): RebaseResult<CragSettingsPatch> {
  const scope = newScope(options.preferMine === true);
  const next: CragSettingsPatch = {};
  if (patch.name !== undefined) {
    next.name = mergeValue(base.name, patch.name, latest.name, scope, {
      field: 'name',
      subject: SETTINGS_SUBJECTS.name,
    });
  }
  if (patch.published !== undefined) {
    next.published = mergeValue(base.published, patch.published, latest.published, scope, {
      field: 'published',
      subject: SETTINGS_SUBJECTS.published,
    });
  }
  if (patch.country !== undefined) {
    const country = mergeValue(base.country, patch.country, latest.country, scope, {
      field: 'country',
      subject: SETTINGS_SUBJECTS.country,
    });
    next.country = country ?? patch.country;
  }
  return result(scope, next);
}

/** For people: `the route "Classic" (grade, topo line) and the description`. */
export function describeConflicts(conflicts: readonly EditConflict[]): string {
  const details = new Map<string, string[]>();
  for (const conflict of conflicts) {
    const list = details.get(conflict.subject) ?? [];
    if (conflict.detail && !list.includes(conflict.detail)) list.push(conflict.detail);
    details.set(conflict.subject, list);
  }
  return joinSubjects([...details].map(([subject, list]) => (
    list.length > 0 ? `${subject} (${list.join(', ')})` : subject
  )));
}
