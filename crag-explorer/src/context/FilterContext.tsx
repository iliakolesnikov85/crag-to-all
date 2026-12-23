import { createContext, useCallback, useContext, useState } from 'react';
import type { Sector } from '../types';
import { fullGradeRange } from '../utils/routes/routesFilter';
import type { SortDirection, SortField } from '../utils/routes/routesSort';

export const FilterContext = createContext<FilterContextType>({
  gradeRange: [0, 0],
  setGradeRange: () => { },
  textFilter: '',
  setTextFilter: () => { },
  hideUnknownGrades: false,
  setHideUnknownGrades: () => { },
  hideSectorsWithoutRoutes: false,
  setHideSectorsWithoutRoutes: () => { },
  isExpanded: false,
  setIsExpanded: () => { },
  sortField: 'grade',
  setSortField: () => { },
  sortDirection: 'desc',
  setSortDirection: () => { },
  resetFilters: () => { },
});

export interface FilterContextType {
  gradeRange: [number, number];
  setGradeRange: (range: [number, number]) => void;
  textFilter: string;
  setTextFilter: (text: string) => void;
  hideUnknownGrades: boolean;
  setHideUnknownGrades: (hide: boolean) => void;
  hideSectorsWithoutRoutes: boolean;
  setHideSectorsWithoutRoutes: (hide: boolean) => void;
  isExpanded: boolean;
  setIsExpanded: (expanded: boolean) => void;
  sortField: SortField;
  setSortField: (field: SortField) => void;
  sortDirection: SortDirection;
  setSortDirection: (direction: SortDirection) => void;
  /** Clear search and the hide flags, and open the grade slider across `sectors`. */
  resetFilters(sectors: readonly Sector[]): void;
}

export const useFilter = () => useContext(FilterContext);

export const useFilterState = (): FilterContextType => {
  const [gradeRange, setGradeRange] = useState<[number, number]>([0, 0]);
  const [textFilter, setTextFilter] = useState('');
  const [hideUnknownGrades, setHideUnknownGrades] = useState(false);
  const [hideSectorsWithoutRoutes, setHideSectorsWithoutRoutes] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [sortField, setSortField] = useState<SortField>('grade');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const resetFilters = useCallback((sectors: readonly Sector[]) => {
    setTextFilter('');
    setHideUnknownGrades(false);
    setHideSectorsWithoutRoutes(false);
    setGradeRange(fullGradeRange(sectors));
  }, []);

  return {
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
    sortField,
    setSortField,
    sortDirection,
    setSortDirection,
    resetFilters,
  };
};
