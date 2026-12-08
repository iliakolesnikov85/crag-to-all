import { MdEdit } from 'react-icons/md';
import Button from '../ui/Button';
import OptionsMenu from '../ui/OptionsMenu';

interface GalleryPhotoMenuProps {
  index: number;
  count: number;
  isCover: boolean;
  disabled?: boolean;
  onToggleCover: () => void;
  onMoveEarlier: () => void;
  onMoveLater: () => void;
  onDelete: () => void;
}

function GalleryPhotoMenu({
  index,
  count,
  isCover,
  disabled = false,
  onToggleCover,
  onMoveEarlier,
  onMoveLater,
  onDelete,
}: GalleryPhotoMenuProps) {
  const moveItems = [
    index > 0 ? { label: 'Move earlier', onSelect: onMoveEarlier } : null,
    index < count - 1 ? { label: 'Move later', onSelect: onMoveLater } : null,
  ].filter((item) => item !== null);
  return (
    <OptionsMenu
      label={`Photo ${index + 1} of ${count} options`}
      disabled={disabled}
      // The photo card clips its overflow, so draw the menu on the document.
      overlay
      items={[
        { label: isCover ? 'Remove cover' : 'Set as cover', onSelect: onToggleCover },
        ...moveItems.map((item, itemIndex) =>
          itemIndex === 0 ? { ...item, separatorBefore: true } : item,
        ),
        { label: 'Delete photo', onSelect: onDelete, separatorBefore: true },
      ]}
      renderButton={({ open, ...buttonProps }) => (
        <Button
          type="button"
          iconOnly
          size="sm"
          variant="secondary"
          active={open}
          {...buttonProps}
        >
          <MdEdit aria-hidden="true" />
        </Button>
      )}
    />
  );
}

export default GalleryPhotoMenu;
