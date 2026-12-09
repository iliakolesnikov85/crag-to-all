import React from 'react';
import { lowestLinePoint, pointsToBezierPath, type LinePoint } from '@crag-to-all/shared-crag';
import { imageAspectRatio } from '../../utils/media/imageAspectRatio';
import './TopoFigure.scss';

interface TopoFigureProps {
  src: string;
  alt: string;
  /** Routes on this topo in their listed order. Route n is labelled n + 1. */
  lines: readonly TopoLine[];
  showNumbers: boolean;
  onNumberClick?: (index: number) => void;
  /** Width over height of the loaded photo. */
  onImageLoad?: (aspectRatio: number) => void;
  /** Present when a click on the photo opens a larger view. */
  onImageClick?: () => void;
  /** Extra controls drawn over the photo, such as a zoom button. */
  children?: React.ReactNode;
}

function hasPath(line: LinePoint[] | undefined): line is LinePoint[] {
  return (line?.length ?? 0) >= 2;
}

/** A topo photo with its route lines and, optionally, route numbers to click. */
function TopoFigure({
  src,
  alt,
  lines,
  showNumbers,
  onNumberClick,
  onImageLoad,
  onImageClick,
  children,
}: TopoFigureProps) {
  return (
    <div className="topo-image-wrapper">
      <img
        className={`topo-image${onImageClick ? ' topo-image--zoomable' : ''}`}
        src={src}
        alt={alt}
        onLoad={(event) => {
          const ratio = imageAspectRatio(event.currentTarget);
          if (ratio !== null) onImageLoad?.(ratio);
        }}
        onClick={onImageClick}
      />
      {lines.some(({ line }) => hasPath(line)) && (
        <svg
          className="topo-svg-overlay"
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          aria-hidden="true"
          style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
        >
          {lines.map(({ line, highlighted }, index) =>
            hasPath(line) ? (
              <path
                key={`line-${index}`}
                className={`route-line${highlighted ? ' route-line--highlighted' : ''}`}
                d={pointsToBezierPath(line)}
              />
            ) : null,
          )}
        </svg>
      )}
      {showNumbers && (
        <div className="route-numbers-container">
          {lines.map(({ line }, index) => {
            const label = line ? lowestLinePoint(line) : undefined;
            if (!label) return null;
            return (
              <div
                key={`route-${index}`}
                className="route-number-overlay"
                onClick={() => onNumberClick?.(index)}
                style={{ left: `${label.x * 100}%`, top: `${label.y * 100}%` }}
              >
                {index + 1}
              </div>
            );
          })}
        </div>
      )}
      {children}
    </div>
  );
}

export interface TopoLine {
  line?: LinePoint[];
  highlighted: boolean;
}

export default TopoFigure;
