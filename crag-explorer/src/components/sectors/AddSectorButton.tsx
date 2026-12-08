import React from 'react';
import { MdAdd } from 'react-icons/md';
import Button from '../ui/Button';
import './AddSectorButton.scss';

interface AddSectorButtonProps {
  onClick(): void;
  /** Placement is on. Pass it only where the button toggles placement. */
  active?: boolean;
}

/**
 * The "+" next to Filters that starts placing a new sector on the map. As a
 * toggle its name stays "Add sector" and aria-pressed tells the state; only the
 * hover hint says that a second press cancels.
 */
const AddSectorButton: React.FC<AddSectorButtonProps> = ({ onClick, active }) => (
  <Button
    variant="primary"
    size="md"
    iconOnly
    className={`add-sector-btn${active ? ' add-sector-btn--active' : ''}`}
    onClick={onClick}
    title={active ? 'Cancel adding sector' : 'Add sector'}
    aria-label="Add sector"
    aria-pressed={active}
  >
    <MdAdd aria-hidden="true" />
  </Button>
);

export default AddSectorButton;
