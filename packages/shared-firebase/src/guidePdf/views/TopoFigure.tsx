import { lowestLinePoint, pointsToBezierPath, type LinePoint } from '@crag-to-all/shared-crag';

interface TopoFigureProps {
  src: string;
  alt: string;
  /** Line of each route on this topo, in listed order. Route n is labelled n + 1. */
  lines: readonly (LinePoint[] | undefined)[];
}

function hasPath(line: LinePoint[] | undefined): line is LinePoint[] {
  return (line?.length ?? 0) >= 2;
}

/** A topo photo with its route lines, and each route's number at the line's lowest point. */
export function TopoFigure({ src, alt, lines }: TopoFigureProps) {
  return (
    <div className="guide-topo__figure">
      <img src={src} alt={alt} />
      {lines.some(hasPath) ? (
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {lines.map((line, index) => (hasPath(line) ? <path key={index} d={pointsToBezierPath(line)} /> : null))}
        </svg>
      ) : null}
      {lines.map((line, index) => {
        const label = line ? lowestLinePoint(line) : undefined;
        if (!label) return null;
        return (
          <span
            key={index}
            className="guide-topo__number"
            style={{ left: `${label.x * 100}%`, top: `${label.y * 100}%` }}
          >
            {index + 1}
          </span>
        );
      })}
    </div>
  );
}
