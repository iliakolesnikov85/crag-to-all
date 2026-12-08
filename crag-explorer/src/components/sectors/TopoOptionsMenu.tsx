import { MdEdit } from 'react-icons/md';
import Button from '../ui/Button';
import OptionsMenu from '../ui/OptionsMenu';

interface TopoOptionsMenuProps {
  index: number;
  count: number;
  disabled?: boolean;
  onDrawLines: () => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}

function TopoOptionsMenu({
  index,
  count,
  disabled = false,
  onDrawLines,
  onDelete,
  onMoveUp,
  onMoveDown,
}: TopoOptionsMenuProps) {
  const position = index + 1;
  const moveItems = [
    index > 0 ? { label: 'Move image up', onSelect: onMoveUp } : null,
    index < count - 1 ? { label: 'Move image down', onSelect: onMoveDown } : null,
  ].filter((item) => item !== null);
  return (
    <OptionsMenu
      label={`Topo image ${position} of ${count} options`}
      disabled={disabled}
      items={[
        { label: 'Draw lines', onSelect: onDrawLines },
        { label: 'Delete topo image', onSelect: onDelete, separatorBefore: true },
        ...moveItems.map((item, itemIndex) =>
          itemIndex === 0 ? { ...item, separatorBefore: true } : item,
        ),
      ]}
      renderButton={({ open, ...buttonProps }) => (
        <Button
          type="button"
          iconOnly
          size="sm"
          variant="ghost"
          active={open}
          {...buttonProps}
        >
          <MdEdit aria-hidden="true" />
        </Button>
      )}
    />
  );
}

export default TopoOptionsMenu;
