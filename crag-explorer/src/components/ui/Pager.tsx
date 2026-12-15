import React from 'react';
import Button from './Button';
import PagerNav from './PagerNav';

const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 500;
const PAGE_SIZE_STEP = 100;

interface PagerProps<T> {
  items: T[];
  onPageItemsChange: (pagedItems: T[]) => void;
  initialPageSize?: number;
  maxPageSize?: number;
  pageSizeStep?: number;
}

function Pager<T>({
  items,
  onPageItemsChange,
  initialPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_PAGE_SIZE,
  pageSizeStep = PAGE_SIZE_STEP,
}: PagerProps<T>) {
  const [pageSize, setPageSize] = React.useState(initialPageSize);
  const [currentPage, setCurrentPage] = React.useState(1);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const canSeeMore = pageSize < maxPageSize && pageSize < totalItems;

  React.useEffect(() => {
    setCurrentPage(1);
  }, [items]);

  React.useEffect(() => {
    if (currentPage !== safePage) {
      setCurrentPage(safePage);
    }
  }, [currentPage, safePage]);

  React.useLayoutEffect(() => {
    onPageItemsChange(items.slice((safePage - 1) * pageSize, safePage * pageSize));
  }, [items, safePage, pageSize, onPageItemsChange]);

  const handleSeeMore = () => {
    if (!canSeeMore) return;
    setPageSize((size) => Math.min(size + pageSizeStep, maxPageSize));
    setCurrentPage(1);
  };

  if (totalItems === 0 || (totalPages <= 1 && !canSeeMore)) {
    return null;
  }

  return (
    <PagerNav currentPage={safePage} totalPages={totalPages} onPageChange={setCurrentPage}>
      <Button
        variant="primary"
        size="md"
        className="pager-see-more"
        onClick={handleSeeMore}
        disabled={!canSeeMore}
      >
        See More
      </Button>
    </PagerNav>
  );
}

export default Pager;
