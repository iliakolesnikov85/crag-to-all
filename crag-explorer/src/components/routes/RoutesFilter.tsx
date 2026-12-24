import React from 'react';
import './RoutesFilter.scss';
import { Route, Sector } from '../../types';
import { useFilter } from '../../context/FilterContext';
import { applyRouteFilters } from '../../utils/routes/routesFilter';
import type { SortField } from '../../utils/routes/routesSort';
import Button from '../ui/Button';
import FilterPanel from '../ui/FilterPanel';
import SortControl, { type SortControlProps } from '../ui/SortControl';
import GradeRangeSlider from './GradeRangeSlider';

interface RoutesFilterProps {
  sectors: Sector[];
  onFilteredRoutesChange?: (filteredRoutes: Route[]) => void;
  onFilteredSectorsChange?: (filteredSectors: Sector[]) => void;
  /** Buttons shown right of Filters, such as Add sector. */
  actions?: React.ReactNode;
  /** The routes table's sort, offered on narrow screens, where the table hides its headers. None on the map. */
  sort?: SortControlProps<SortField>;
}

const RoutesFilter: React.FC<RoutesFilterProps> = ({
  sectors,
  onFilteredRoutesChange,
  onFilteredSectorsChange,
  actions,
  sort,
}) => {
  // Use shared filter state from context
  const {
    gradeRange,
    setGradeRange,
    textFilter,
    setTextFilter,
    hideUnknownGrades,
    setHideUnknownGrades,
    hideSectorsWithoutRoutes,
    setHideSectorsWithoutRoutes,
    isExpanded,
    setIsExpanded,
    resetFilters,
  } = useFilter();

  const {
    availableGrades,
    showGradeSlider,
    isGradeRangeSet,
    filteredRoutes,
    filteredSectors,
  } = React.useMemo(
    () =>
      applyRouteFilters(sectors, {
        gradeRange,
        textFilter,
        hideUnknownGrades,
        hideSectorsWithoutRoutes,
      }),
    [sectors, gradeRange, textFilter, hideUnknownGrades, hideSectorsWithoutRoutes],
  );

  // Initialize grade range when the slider becomes usable; reset if out of bounds
  React.useEffect(() => {
    if (!showGradeSlider) return;
    const max = availableGrades.length - 1;
    const outOfBounds =
      gradeRange[0] < 0 ||
      gradeRange[1] < 0 ||
      gradeRange[0] > max ||
      gradeRange[1] > max;
    if (outOfBounds || (gradeRange[0] === 0 && gradeRange[1] === 0)) {
      setGradeRange([0, max]);
    }
  }, [availableGrades, showGradeSlider, gradeRange, setGradeRange]);

  // Notify parent of filtered routes changes
  React.useEffect(() => {
    onFilteredRoutesChange?.(filteredRoutes);
  }, [filteredRoutes, onFilteredRoutesChange]);

  // Notify parent of filtered sectors changes
  React.useEffect(() => {
    onFilteredSectorsChange?.(filteredSectors);
  }, [filteredSectors, onFilteredSectorsChange]);

  const expandableFilterCount =
    Number(hideUnknownGrades) +
    Number(hideSectorsWithoutRoutes) +
    Number(isGradeRangeSet);

  return (
    <FilterPanel
      className="routes-filter"
      search={textFilter}
      onSearchChange={setTextFilter}
      searchPlaceholder="Search routes or sectors..."
      searchLabel="Search routes or sectors"
      activeCount={expandableFilterCount}
      expanded={isExpanded}
      onExpandedChange={setIsExpanded}
      actions={actions}
    >
      {sort ? <SortControl {...sort} /> : null}

      {showGradeSlider && (
        <GradeRangeSlider grades={availableGrades} value={gradeRange} onChange={setGradeRange} />
      )}

      <div className="hide-unknown-grades">
        <div className="checkbox-row">
          <div className="checkbox-group">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={hideSectorsWithoutRoutes}
                onChange={(e) => setHideSectorsWithoutRoutes(e.target.checked)}
                className="checkbox-input"
              />
              <span className="checkbox-text">Hide sectors without routes</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={hideUnknownGrades}
                onChange={(e) => setHideUnknownGrades(e.target.checked)}
                className="checkbox-input"
              />
              <span className="checkbox-text">Hide ? grade</span>
            </label>
          </div>

          <Button
            variant="danger"
            size="sm"
            onClick={() => resetFilters(sectors)}
            disabled={expandableFilterCount === 0 && !textFilter.trim()}
            title="Reset filters"
          >
            Reset
          </Button>
        </div>
      </div>
    </FilterPanel>
  );
};

export default RoutesFilter;
