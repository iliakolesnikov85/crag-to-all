import { MdPlayArrow } from 'react-icons/md';
import Button from './Button';
import './FiltersButton.scss';

interface FiltersButtonProps {
  /** Filters set behind the button. It turns red and shows the count while any is set. */
  activeCount: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** The id of the filters it opens and closes. */
  controls: string;
  className?: string;
}

/** Filters: opens and closes the filters below it. Its arrow points down while they are open. */
function FiltersButton({ activeCount, expanded, onExpandedChange, controls, className }: FiltersButtonProps) {
  const classes = ['filters-button', className].filter(Boolean).join(' ');
  return (
    <Button
      variant={activeCount > 0 ? 'danger' : 'primary'}
      size="md"
      className={classes}
      onClick={() => onExpandedChange(!expanded)}
      aria-expanded={expanded}
      aria-controls={controls}
    >
      <span className={`filters-button__icon${expanded ? ' is-expanded' : ''}`}>
        <MdPlayArrow aria-hidden="true" />
      </span>
      <span className="filters-button__label">
        Filters{activeCount > 0 ? ` (${activeCount})` : ''}
      </span>
    </Button>
  );
}

export default FiltersButton;
