import React from 'react';
import { MdChevronLeft, MdChevronRight } from 'react-icons/md';
import { buildPagerItems } from '../../utils/common/pager';
import Button from './Button';
import './Pager.scss';

interface PagerNavProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  /** While a page loads, so a second press does not skip ahead. */
  disabled?: boolean;
  /** Controls before the arrows, such as See More. */
  children?: React.ReactNode;
}

/**
 * Previous, numbered pages, and Next. It holds no state: client-side paging
 * (`Pager`) and server-side cursor paging (`useCursorPages`) both drive it.
 */
function PagerNav({ currentPage, totalPages, onPageChange, disabled = false, children }: PagerNavProps) {
  const pageItems = buildPagerItems(currentPage, totalPages);

  return (
    <nav className="pager" aria-label="Pagination">
      {children}

      <Button
        variant="secondary"
        size="md"
        iconOnly
        onClick={() => onPageChange(currentPage - 1)}
        disabled={disabled || currentPage <= 1}
        aria-label="Previous page"
      >
        <MdChevronLeft aria-hidden="true" />
      </Button>

      {pageItems.map((item, index) =>
        item === 'ellipsis' ? (
          <span key={`ellipsis-${index}`} className="pager-ellipsis" aria-hidden="true">
            …
          </span>
        ) : (
          <Button
            key={item}
            variant="secondary"
            size="md"
            active={item === currentPage}
            disabled={disabled}
            onClick={() => onPageChange(item)}
            aria-label={`Page ${item}`}
            aria-current={item === currentPage ? 'page' : undefined}
          >
            {item}
          </Button>
        )
      )}

      <Button
        variant="secondary"
        size="md"
        iconOnly
        onClick={() => onPageChange(currentPage + 1)}
        disabled={disabled || currentPage >= totalPages}
        aria-label="Next page"
      >
        <MdChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}

export default PagerNav;
