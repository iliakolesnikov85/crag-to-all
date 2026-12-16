import { useState } from 'react';
import { MdZoomOutMap } from 'react-icons/md';
import Button from '../ui/Button';
import TopoFigure, { type TopoLine } from './TopoFigure';
import TopoViewerModal from './TopoViewerModal';
import './ZoomableTopo.scss';

interface ZoomableTopoProps {
  src: string;
  /** Place of this topo on the page, from 1. */
  number: number;
  /** Topos on the page. */
  count: number;
  lines: readonly TopoLine[];
  /** Present when the topo shows route numbers. Gets the index of the clicked route. */
  onNumberClick?: (index: number) => void;
}

/** A topo with its route lines. A click on it, or its zoom button, opens it full screen. */
function ZoomableTopo({ src, number, count, lines, onNumberClick }: ZoomableTopoProps) {
  const [zoomed, setZoomed] = useState(false);
  const alt = `Topo ${number}`;
  const showNumbers = onNumberClick !== undefined;
  return (
    <div className="topo-image-container">
      <TopoFigure
        src={src}
        alt={alt}
        lines={lines}
        showNumbers={showNumbers}
        onNumberClick={onNumberClick}
        onImageClick={() => setZoomed(true)}
      >
        <Button
          type="button"
          variant="secondary"
          size="sm"
          iconOnly
          className="topo-zoom-button"
          aria-label={`Zoom topo ${number}`}
          onClick={() => setZoomed(true)}
        >
          <MdZoomOutMap aria-hidden="true" />
        </Button>
      </TopoFigure>
      {zoomed ? (
        <TopoViewerModal
          title={`Topo ${number} of ${count}`}
          src={src}
          alt={alt}
          lines={lines}
          showNumbers={showNumbers}
          onNumberClick={onNumberClick}
          onClose={() => setZoomed(false)}
        />
      ) : null}
    </div>
  );
}

export default ZoomableTopo;
