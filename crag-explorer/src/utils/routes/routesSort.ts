import { Route, Sector } from '../../types';
import { compareGrades, isUnknownGrade } from './grades';

function isNullOrEmpty(value: unknown): value is null | undefined | '' {
  return value === null || value === undefined || value === '';
}

function createEmptySectorRoute(sector: Sector): RouteListRow {
  return {
    id: `empty:${sector.name}`,
    name: '',
    grade: '',
    sectorName: sector.name,
    description: '',
    tags: [],
    images: [],
    isEmptySector: true,
    sectorTopoFile: sector.images[0]?.imageFile,
  };
}

/** Each field's name, as the routes table's column headers and the Sort by menu show it, in that menu's order. */
export const ROUTE_SORT_LABELS: Readonly<Record<SortField, string>> = {
  name: 'Name',
  grade: 'Grade',
  rating: 'Rating',
  ascentCount: 'Ascents',
  sectorName: 'Sector',
};

/** A route field the routes table sorts by. A route without an `ascentCount` sinks like an empty value. */
export type SortField = 'name' | 'grade' | 'rating' | 'ascentCount' | 'sectorName';

export type SortDirection = 'asc' | 'desc';

/**
 * Routes list row: real routes, or UI placeholders for empty sectors. A
 * placeholder has no route topo, so it carries its sector's first topo for the
 * thumbnail.
 */
export type RouteListRow = Route & { isEmptySector?: boolean; sectorTopoFile?: string };

export function compareRouteValues(
  a: RouteListRow,
  b: RouteListRow,
  field: SortField,
  direction: SortDirection,
): number {
  const aValue = a[field];
  const bValue = b[field];
  const multiplier = direction === 'asc' ? 1 : -1;

  // Empty values always sink to the bottom, regardless of sort direction
  if (isNullOrEmpty(aValue) && isNullOrEmpty(bValue)) return 0;
  if (isNullOrEmpty(aValue)) return 1;
  if (isNullOrEmpty(bValue)) return -1;

  if (field === 'rating') {
    const aRating = a.rating ?? 0;
    const bRating = b.rating ?? 0;
    return multiplier * (aRating - bRating);
  }

  if (field === 'grade') {
    if (isUnknownGrade(aValue) && isUnknownGrade(bValue)) return 0;
    if (isUnknownGrade(aValue)) return 1;
    if (isUnknownGrade(bValue)) return -1;

    return multiplier * compareGrades(aValue as string, bValue as string);
  }

  if (typeof aValue === 'string' && typeof bValue === 'string') {
    return multiplier * aValue.toLowerCase().localeCompare(bValue.toLowerCase());
  }

  if (aValue < bValue) return multiplier * -1;
  if (aValue > bValue) return multiplier * 1;
  return 0;
}

export function sortRouteRows(
  filteredRoutes: Route[],
  filteredSectors: Sector[],
  field: SortField,
  direction: SortDirection,
): RouteListRow[] {
  const artificialRoutes = filteredSectors
    .filter((sector) => sector.routes.length === 0)
    .map(createEmptySectorRoute);

  return [...filteredRoutes, ...artificialRoutes].sort((a, b) =>
    compareRouteValues(a, b, field, direction),
  );
}
