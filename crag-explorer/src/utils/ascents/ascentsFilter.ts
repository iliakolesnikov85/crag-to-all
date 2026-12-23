import {
  ROUTE_TYPES,
  type AscentType,
  type AscentView,
  type RouteType,
} from '@crag-to-all/shared-crag';
import { compareGrades } from '../routes/grades';
import { getAvailableGrades, isGradeInRange } from '../routes/routesFilter';

/** A shorter search matches every ascent, as on the Routes tab. */
const MIN_SEARCH_LENGTH = 2;

/** What the logbook's search box and filters hold. */
interface AscentFilters {
  search: string;
  /** Empty for every route type, and routes with none. */
  routeTypes: readonly RouteType[];
  /**
   * The easiest and the hardest base grade kept, or null for the whole scale. Grades, not
   * slider indexes, so the range stays put when the logbook gains or loses a grade.
   */
  gradeRange: readonly [string, string] | null;
  /** First day kept, `YYYY-MM-DD`. Blank for no limit. */
  from: string;
  /** Last day kept, `YYYY-MM-DD`. Blank for no limit. */
  until: string;
  /** Empty for every ascent type. */
  ascentTypes: readonly AscentType[];
}

interface AscentFilterResult {
  /** Base grades of the whole logbook, easiest first: the slider's marks. */
  grades: string[];
  /** The route types to offer: those in the logbook, and any still chosen. In `ROUTE_TYPES` order. */
  routeTypes: RouteType[];
  /** The slider's handles: the chosen range kept within `grades`. */
  gradeRange: [number, number];
  /** The ascents that pass every filter, in the order given. */
  ascents: AscentView[];
  /** Filters set in the panel. The search is not counted. */
  activeCount: number;
}

function matchesSearch(ascent: AscentView, term: string): boolean {
  if (term.length < MIN_SEARCH_LENGTH) return true;
  const { name, sectorName, cragName } = ascent.route;
  return [name, sectorName, cragName].some((text) => text.toLowerCase().includes(term));
}

/**
 * The slider's handles for the chosen grades: from the first of `grades` at or above the
 * easiest to the last at or below the hardest. Null, one grade or none, or a range that
 * holds none of `grades` now, is the whole scale.
 */
function sliderRange(range: AscentFilters['gradeRange'], grades: readonly string[]): [number, number] {
  const whole: [number, number] = [0, Math.max(grades.length - 1, 0)];
  if (!range || grades.length <= 1) return whole;
  const [easiest, hardest] = range;
  const low = grades.findIndex((grade) => compareGrades(grade, easiest) >= 0);
  let high = grades.length - 1;
  while (high >= 0 && compareGrades(grades[high], hardest) > 0) high -= 1;
  return low === -1 || low > high ? whole : [low, high];
}

function isNarrowed(range: readonly [number, number], count: number): boolean {
  return count > 1 && (range[0] > 0 || range[1] < count - 1);
}

function inDays(date: string, from: string, until: string): boolean {
  return (!from || date >= from) && (!until || date <= until);
}

export const EMPTY_ASCENT_FILTERS: AscentFilters = {
  search: '',
  routeTypes: [],
  gradeRange: null,
  from: '',
  until: '',
  ascentTypes: [],
};

export type { AscentFilterResult, AscentFilters };

/**
 * The logbook through its filters. Grades and route types come from the whole
 * logbook, so the filters do not change while they narrow the list.
 */
export function applyAscentFilters(
  ascents: readonly AscentView[],
  filters: AscentFilters,
): AscentFilterResult {
  const grades = getAvailableGrades(ascents.map((ascent) => ascent.route));
  const present = new Set(ascents.map((ascent) => ascent.route.type));
  const routeTypes = ROUTE_TYPES.filter((type) => present.has(type) || filters.routeTypes.includes(type));
  const gradeRange = sliderRange(filters.gradeRange, grades);
  const gradeNarrowed = isNarrowed(gradeRange, grades.length);
  const term = filters.search.trim().toLowerCase();

  const kept = ascents.filter((ascent) => {
    const { type: routeType, grade } = ascent.route;
    return matchesSearch(ascent, term)
      && (filters.routeTypes.length === 0 || (routeType !== undefined && filters.routeTypes.includes(routeType)))
      && isGradeInRange(grade, grades, gradeRange, false)
      && inDays(ascent.date, filters.from, filters.until)
      && (filters.ascentTypes.length === 0 || filters.ascentTypes.includes(ascent.type));
  });

  const activeCount =
    Number(filters.routeTypes.length > 0)
    + Number(gradeNarrowed)
    + Number(Boolean(filters.from || filters.until))
    + Number(filters.ascentTypes.length > 0);

  return { grades, routeTypes, gradeRange, ascents: kept, activeCount };
}
