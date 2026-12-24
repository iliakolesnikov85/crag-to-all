import { useId } from 'react';
import { MdArrowDownward, MdArrowUpward } from 'react-icons/md';
import Button from './Button';
import './SortControl.scss';

interface SortControlProps<F extends string> {
  /** The fields to sort by, in the menu's order. */
  options: ReadonlyArray<{ value: F; label: string }>;
  field: F;
  direction: 'asc' | 'desc';
  /**
   * Sorts as a click on that column's header does: a field picked in the
   * menu sorts its first way, and the button sorts the same field the other way.
   */
  onSort: (field: F) => void;
}

/**
 * Sort by and the order, for a table on a narrow screen, where it hides its
 * column headers. Wide screens do not show it: there the headers sort.
 */
function SortControl<F extends string>({ options, field, direction, onSort }: SortControlProps<F>) {
  const selectId = useId();
  const ascending = direction === 'asc';
  const order = ascending ? 'Ascending' : 'Descending';
  return (
    <div className="sort-control">
      <label className="sort-control__field" htmlFor={selectId}>
        <span className="sort-control__label">Sort by</span>
        <select
          id={selectId}
          className="sort-control__select"
          value={field}
          onChange={(event) => onSort(event.target.value as F)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>
      <Button
        variant="secondary"
        size="md"
        className="sort-control__direction"
        onClick={() => onSort(field)}
        aria-label={order}
        title={`${order}: reverse the order`}
      >
        {ascending ? <MdArrowUpward aria-hidden="true" /> : <MdArrowDownward aria-hidden="true" />}
      </Button>
    </div>
  );
}

export type { SortControlProps };

export default SortControl;
