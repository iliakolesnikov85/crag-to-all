import type { CragData, Route, Sector } from '../../types';

function counted(route: Route, routeId: string): boolean {
  return route.id === routeId && route.ascentCount !== undefined;
}

export function ascentCountLabel(count: number): string {
  return count === 1 ? '1 ascent' : `${count} ascents`;
}

/**
 * The crag with this route's `ascentCount` moved by `delta`, never below 0.
 * The same object when the route is not there or has no count, such as on a
 * pack saved before counts existed.
 */
export function withRouteAscentCount(data: CragData, routeId: string, delta: number): CragData {
  if (!data.sectors.some((sector) => sector.routes.some((route) => counted(route, routeId)))) return data;
  return {
    ...data,
    sectors: data.sectors.map((sector) => {
      if (!sector.routes.some((route) => counted(route, routeId))) return sector;
      return {
        ...sector,
        routes: sector.routes.map((route) => (
          counted(route, routeId)
            ? { ...route, ascentCount: Math.max(0, (route.ascentCount ?? 0) + delta) }
            : route
        )),
      };
    }),
  };
}

/** False on a pack saved before counts existed, whose routes have none. */
export function hasAscentCounts(sectors: readonly Sector[]): boolean {
  return sectors.some((sector) => sector.routes.some((route) => route.ascentCount !== undefined));
}

/**
 * `next` with each route's `ascentCount` taken from the route of `previous`
 * with its id. A sector write's response carries no counts. A route that is
 * new has no ascents yet, so it gets 0. `cragHasCounts`, from
 * `hasAscentCounts` over the whole crag, is false for a crag without counts,
 * which keeps `next` as it is. One sector cannot tell: it may have had no routes.
 */
export function withAscentCountsFrom(previous: Sector | undefined, next: Sector, cragHasCounts: boolean): Sector {
  if (!cragHasCounts) return next;
  const counts = new Map(
    (previous?.routes ?? []).flatMap((route) => (
      route.ascentCount !== undefined ? [[route.id, route.ascentCount] as const] : []
    )),
  );
  return {
    ...next,
    routes: next.routes.map((route) => ({ ...route, ascentCount: counts.get(route.id) ?? 0 })),
  };
}
