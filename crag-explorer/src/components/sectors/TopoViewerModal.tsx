import { useState } from 'react';
import Modal from '../ui/Modal';
import OpenOriginalLink from '../zoom/OpenOriginalLink';
import ZoomPanViewport from '../zoom/ZoomPanViewport';
import TopoFigure, { type TopoLine } from './TopoFigure';

interface TopoViewerModalProps {
  title: string;
  src: string;
  alt: string;
  lines: readonly TopoLine[];
  showNumbers: boolean;
  onNumberClick?: (index: number) => void;
  onClose: () => void;
}

/** One topo with its route lines, zoomable. Give it a `key` per topo so a new one loads its own size. */
function TopoViewerModal({
  title,
  src,
  alt,
  lines,
  showNumbers,
  onNumberClick,
  onClose,
}: TopoViewerModalProps) {
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      wide
      flush
      footer={src ? <OpenOriginalLink href={src} /> : undefined}
    >
      <ZoomPanViewport aspectRatio={aspectRatio}>
        <TopoFigure
          src={src}
          alt={alt}
          lines={lines}
          showNumbers={showNumbers}
          onNumberClick={onNumberClick}
          onImageLoad={setAspectRatio}
        />
      </ZoomPanViewport>
    </Modal>
  );
}

export default TopoViewerModal;
