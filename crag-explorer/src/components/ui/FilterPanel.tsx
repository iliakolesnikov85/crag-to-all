import React, { useId } from 'react';
import { MdClose, MdPlayArrow } from 'react-icons/md';
import Button from './Button';
import './FilterPanel.scss';

interface FilterPanelProps {
  search: string;
  onSearchChange: (search: string) => void;
  searchPlaceholder: string;
  /** Names the search box for screen readers. */
  searchLabel: string;
  /** Filters set in the panel. The search is not counted. */
  activeCount: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Buttons shown right of Filters, such as Add sector. */
  actions?: React.ReactNode;
  className?: string;
  /** The filters that Filters opens and closes. */
  children: React.ReactNode;
}

/**
 * A search box and a Filters button that opens the filters below it. The
 * button turns red and shows a count while any filter is set.
 */
function FilterPanel({
  search,
  onSearchChange,
  searchPlaceholder,
  searchLabel,
  activeCount,
  expanded,
  onExpandedChange,
  actions,
  className,
  children,
}: FilterPanelProps) {
  const contentId = useId();
  const classes = ['filter-panel', className].filter(Boolean).join(' ');

  return (
    <div className={classes}>
      <div className="filter-header">
        <div className="text-filter-container">
          <input
            type="text"
            placeholder={searchPlaceholder}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            className="text-filter-input"
            aria-label={searchLabel}
          />
          {search && (
            <Button
              variant="danger"
              size="sm"
              iconOnly
              className="clear-text-btn"
              onClick={() => onSearchChange('')}
              title="Clear search"
              aria-label="Clear search"
            >
              <MdClose aria-hidden="true" />
            </Button>
          )}
        </div>
        <Button
          variant={activeCount > 0 ? 'danger' : 'primary'}
          size="md"
          className={`expand-control ${expanded ? 'expanded' : 'collapsed'}`}
          onClick={() => onExpandedChange(!expanded)}
          aria-expanded={expanded}
          aria-controls={contentId}
        >
          <span className={`expand-icon ${expanded ? 'expanded' : ''}`}>
            <MdPlayArrow aria-hidden="true" />
          </span>
          <span className="filter-label">
            Filters{activeCount > 0 ? ` (${activeCount})` : ''}
          </span>
        </Button>
        {actions ? <div className="filter-actions">{actions}</div> : null}
      </div>

      <div id={contentId} className={`filter-content ${expanded ? 'expanded' : ''}`}>
        {children}
      </div>
    </div>
  );
}

export default FilterPanel;
