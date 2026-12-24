import { ASCENT_TYPES, type RouteType } from '@crag-to-all/shared-crag';
import { useId } from 'react';
import { ASCENT_TYPE_LABELS } from '../../utils/ascents/ascentDraft';
import { EMPTY_ASCENT_FILTERS, type AscentFilters } from '../../utils/ascents/ascentsFilter';
import { ASCENT_SORT_LABELS, type AscentSort, type AscentSortField } from '../../utils/ascents/ascentsSort';
import GradeRangeSlider from '../routes/GradeRangeSlider';
import Button from '../ui/Button';
import ChoiceGroup from '../ui/ChoiceGroup';
import FilterPanel from '../ui/FilterPanel';
import SortControl from '../ui/SortControl';
import './AscentsFilter.scss';

const ASCENT_TYPE_OPTIONS = ASCENT_TYPES.map((type) => ({ value: type, label: ASCENT_TYPE_LABELS[type] }));
const SORT_OPTIONS = (Object.keys(ASCENT_SORT_LABELS) as AscentSortField[])
  .map((field) => ({ value: field, label: ASCENT_SORT_LABELS[field] }));

interface AscentsFilterProps {
  filters: AscentFilters;
  onChange: (filters: AscentFilters) => void;
  sort: AscentSort;
  /** Sorts as a click on that column's header does: the field's first way, or the other way on the same field. */
  onSort: (field: AscentSortField) => void;
  /** Base grades of the logbook, easiest first. The slider shows for two or more. */
  grades: readonly string[];
  /** The slider's handles, within `grades`. */
  gradeRange: [number, number];
  /** Route types to offer. None hides the choice. */
  routeTypes: readonly RouteType[];
  activeCount: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}

function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/**
 * Search and filters of the logbook: grade, route type, ascent type, and a
 * range of days. On narrow screens, where the table hides its column headers,
 * it offers their sort too.
 */
function AscentsFilter({
  filters,
  onChange,
  sort,
  onSort,
  grades,
  gradeRange,
  routeTypes,
  activeCount,
  expanded,
  onExpandedChange,
}: AscentsFilterProps) {
  const idPrefix = useId();
  const fromId = `${idPrefix}-from`;
  const untilId = `${idPrefix}-until`;
  const update = (patch: Partial<AscentFilters>) => onChange({ ...filters, ...patch });

  // The whole scale is stored as null, so a grade added later is not left out.
  const chooseGrades = ([low, high]: [number, number]) => {
    const whole = low === 0 && high === grades.length - 1;
    update({ gradeRange: whole ? null : [grades[low], grades[high]] });
  };

  return (
    <FilterPanel
      className="ascents-filter"
      search={filters.search}
      onSearchChange={(search) => update({ search })}
      searchPlaceholder="Search routes, sectors or crags..."
      searchLabel="Search routes, sectors or crags"
      activeCount={activeCount}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    >
      <SortControl options={SORT_OPTIONS} field={sort.field} direction={sort.direction} onSort={onSort} />

      {grades.length > 1 ? (
        <GradeRangeSlider grades={grades} value={gradeRange} onChange={chooseGrades} />
      ) : null}

      <div className="ascents-filter__fields">
        {routeTypes.length > 0 ? (
          <ChoiceGroup
            label="Route type"
            options={routeTypes.map((type) => ({ value: type, label: type }))}
            selected={filters.routeTypes}
            onToggle={(type) => update({ routeTypes: toggled(filters.routeTypes, type) })}
          />
        ) : null}
        <ChoiceGroup
          label="Ascent type"
          options={ASCENT_TYPE_OPTIONS}
          selected={filters.ascentTypes}
          onToggle={(type) => update({ ascentTypes: toggled(filters.ascentTypes, type) })}
        />
        <div className="ascents-filter__dates">
          <label className="ascents-filter__field" htmlFor={fromId}>
            <span className="ascents-filter__label">From</span>
            <input
              id={fromId}
              type="date"
              className="ascents-filter__input"
              value={filters.from}
              max={filters.until || undefined}
              onChange={(event) => update({ from: event.target.value })}
            />
          </label>
          <label className="ascents-filter__field" htmlFor={untilId}>
            <span className="ascents-filter__label">Until</span>
            <input
              id={untilId}
              type="date"
              className="ascents-filter__input"
              value={filters.until}
              min={filters.from || undefined}
              onChange={(event) => update({ until: event.target.value })}
            />
          </label>
        </div>
        <Button
          variant="danger"
          size="sm"
          className="ascents-filter__reset"
          onClick={() => onChange(EMPTY_ASCENT_FILTERS)}
          disabled={activeCount === 0 && !filters.search.trim()}
          title="Reset filters"
        >
          Reset
        </Button>
      </div>
    </FilterPanel>
  );
}

export default AscentsFilter;
