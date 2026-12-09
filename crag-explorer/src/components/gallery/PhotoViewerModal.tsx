import { useEffect, useState } from 'react';
import { MdChevronLeft, MdChevronRight } from 'react-icons/md';
import type { CragImage } from '../../types';
import { getCragGalleryImageUrl, getCragGalleryThumbUrl } from '../../utils/storage/firebaseStorage';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import OpenOriginalLink from '../zoom/OpenOriginalLink';
import ZoomPanViewport from '../zoom/ZoomPanViewport';
import GalleryPhoto from './GalleryPhoto';
import './PhotoViewerModal.scss';

interface PhotoViewerModalProps {
  cragId: string;
  /** Alt text of the photo at `index`. */
  photoLabel: (index: number) => string;
  images: readonly CragImage[];
  /** Photo on screen, or null when the viewer is closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

interface ZoomablePhotoProps {
  sources: readonly string[];
  alt: string;
}

/** Give it a `key` per photo, so a new photo starts unzoomed and loads its own size. */
function ZoomablePhoto({ sources, alt }: ZoomablePhotoProps) {
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  return (
    <ZoomPanViewport aspectRatio={aspectRatio}>
      <GalleryPhoto className="photo-viewer__photo" sources={sources} alt={alt} onLoad={setAspectRatio} />
    </ZoomPanViewport>
  );
}

/** Full-size gallery photo with zoom, previous and next. Arrow keys step through the photos. */
function PhotoViewerModal({
  cragId,
  photoLabel,
  images,
  index,
  onIndexChange,
  onClose,
}: PhotoViewerModalProps) {
  const count = images.length;
  const current = index !== null && index >= 0 && index < count ? index : null;

  useEffect(() => {
    if (current === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' && current > 0) onIndexChange(current - 1);
      if (event.key === 'ArrowRight' && current < count - 1) onIndexChange(current + 1);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [current, count, onIndexChange]);

  const image = current === null ? undefined : images[current];
  return (
    <Modal
      open={image !== undefined}
      title={current === null ? 'Photo' : `Photo ${current + 1} of ${count}`}
      onClose={onClose}
      wide
      flush
      footer={
        current === null ? undefined : (
          <div className="photo-viewer__nav">
            <Button
              type="button"
              variant="secondary"
              disabled={current === 0}
              onClick={() => onIndexChange(current - 1)}
            >
              <MdChevronLeft aria-hidden="true" /> Previous
            </Button>
            {image ? <OpenOriginalLink href={getCragGalleryImageUrl(cragId, image.imageFile)} /> : null}
            <Button
              type="button"
              variant="secondary"
              disabled={current === count - 1}
              onClick={() => onIndexChange(current + 1)}
            >
              Next <MdChevronRight aria-hidden="true" />
            </Button>
          </div>
        )
      }
    >
      {image && current !== null ? (
        <div className="photo-viewer">
          <ZoomablePhoto
            key={image.imageFile}
            sources={[
              getCragGalleryImageUrl(cragId, image.imageFile),
              getCragGalleryThumbUrl(cragId, image.imageFile),
            ]}
            alt={photoLabel(current)}
          />
        </div>
      ) : null}
    </Modal>
  );
}

export default PhotoViewerModal;
