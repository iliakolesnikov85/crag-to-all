import { ASCENT_TYPES, type AscentView } from '@crag-to-all/shared-crag';
import { compareGrades, isUnknownGrade } from '../routes/grades';
import { newestFirst } from './ascentList';

/** Ascending order of each column. The date column breaks a tie by the time of the save. */
const ASCENDING: Readonly<Record<AscentSortField, AscentCompare>> = {
  route: (a, b) => compareText(a.route.name, b.route.name),
  grade: (a, b) => compareGrades(a.route.grade, b.route.grade),
  crag: (a, b) => compareText(a.route.cragName, b.route.cragName),
  routeType: (a, b) => compareText(a.route.type ?? '', b.route.type ?? ''),
  date: (a, b) => newestFirst(b, a),
  ascentType: (a, b) => ASCENT_TYPES.indexOf(a.type) - ASCENT_TYPES.indexOf(b.type),
};

type AscentSortField = 'route' | 'grade' | 'crag' | 'routeType' | 'date' | 'ascentType';

type AscentSortDirection = 'asc' | 'desc';

interface AscentSort {
  field: AscentSortField;
  direction: AscentSortDirection;
}

type AscentCompare = (a: AscentView, b: AscentView) => number;

function compareText(a: string, b: string): number {
  return a.toLowerCase().localeCompare(b.toLowerCase());
}

/** An unknown grade or a missing route type goes last in either direction. */
function hasNoValue(ascent: AscentView, field: AscentSortField): boolean {
  if (field === 'grade') return !ascent.route.grade.trim() || isUnknownGrade(ascent.route.grade);
  if (field === 'routeType') return ascent.route.type === undefined;
  return false;
}

export const DEFAULT_ASCENT_SORT: AscentSort = { field: 'date', direction: 'desc' };

/** Each field's name, as the table's column headers and the Sort by menu show it, in that menu's order. */
export const ASCENT_SORT_LABELS: Readonly<Record<AscentSortField, string>> = {
  route: 'Route',
  grade: 'Grade',
  crag: 'Crag',
  routeType: 'Type',
  date: 'Ascent date',
  ascentType: 'Ascent type',
};

export type { AscentSort, AscentSortDirection, AscentSortField };

/** A sorted copy. Ties keep the API's order: newest day first, then the latest saved. */
export function sortAscents(ascents: readonly AscentView[], { field, direction }: AscentSort): AscentView[] {
  const multiplier = direction === 'asc' ? 1 : -1;
  return [...ascents].sort((a, b) => {
    const aEmpty = hasNoValue(a, field);
    const bEmpty = hasNoValue(b, field);
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    const order = aEmpty ? 0 : multiplier * ASCENDING[field](a, b);
    return order || newestFirst(a, b);
  });
}

/** The sort after a click on a column: the other way on the same column, else that column's first way. */
export function nextAscentSort(current: AscentSort, field: AscentSortField): AscentSort {
  if (current.field === field) {
    return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: field === 'date' ? 'desc' : 'asc' };
}
