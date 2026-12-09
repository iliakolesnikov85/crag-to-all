import React, { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useCrag } from '../../context/CragContext';
import { integerTicks } from '../../utils/common/integerTicks';
import { getBaseGrade, getGradeColor } from '../../utils/routes/grades';
import './GradeHistogram.scss';

const CHART_HEIGHT = 300;
// Room for the y tick labels on the left and the tilted grade labels below.
const MARGIN = { top: 20, right: 8, bottom: 44, left: 32 };
// Share of each grade's slot left empty around its bar.
const BAND_PADDING = 0.18;
// Used when the container reports no width, as in jsdom.
const FALLBACK_WIDTH = 600;
const COUNT_LABEL_GAP = 6;
const GRADE_LABEL_GAP = 14;
const TICK_LABEL_GAP = 6;
const GRADE_LABEL_ANGLE = -30;

interface GradeCount {
  grade: string;
  count: number;
}

interface GradeHistogramProps {
  gradeData: GradeCount[];
  title?: string;
}

interface BarLayout extends GradeCount {
  x: number;
  y: number;
  width: number;
  height: number;
  center: number;
  fill: string;
}

interface HistogramLayout {
  bars: BarLayout[];
  ticks: { value: number; y: number }[];
}

/** The element's width in px, kept current with ResizeObserver where it exists. */
function useContainerWidth(): [React.RefCallback<HTMLDivElement>, number] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    setWidth(element.clientWidth || FALLBACK_WIDTH);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Places one bar per grade, in the order getGradeCounts sorted them. */
function layoutHistogram(gradeData: GradeCount[], width: number): HistogramLayout {
  const ticks = integerTicks(Math.max(...gradeData.map((row) => row.count)));
  const top = Math.max(1, ticks[ticks.length - 1]);
  const baseline = CHART_HEIGHT - MARGIN.bottom;
  const toY = (value: number) => baseline - (value / top) * (baseline - MARGIN.top);
  const band = Math.max(0, width - MARGIN.left - MARGIN.right) / gradeData.length;
  const barWidth = band * (1 - BAND_PADDING);

  const bars = gradeData.map((row, index) => {
    const x = MARGIN.left + index * band + (band - barWidth) / 2;
    const y = toY(row.count);
    return {
      ...row,
      x,
      y,
      width: barWidth,
      height: baseline - y,
      center: x + barWidth / 2,
      fill: getGradeColor(getBaseGrade(row.grade)),
    };
  });

  return { bars, ticks: ticks.map((value) => ({ value, y: toY(value) })) };
}

const GradeHistogram: React.FC<GradeHistogramProps> = ({ gradeData, title }) => {
  const { getUrl } = useCrag();
  const [chartRef, width] = useContainerWidth();
  const layout = useMemo(
    () => (gradeData.length > 0 && width > 0 ? layoutHistogram(gradeData, width) : null),
    [gradeData, width],
  );
  const summary = gradeData.map((row) => `${row.grade} ${row.count}`).join(', ');
  const gradeLabelY = CHART_HEIGHT - MARGIN.bottom + GRADE_LABEL_GAP;

  return (
    <div className="grade-histogram">
      <h3 className="grade-histogram__title">
        <Link to={getUrl(`routes`)} className="grade-histogram__title">
          {title || `${gradeData.reduce((acc, curr) => acc + curr.count, 0)} Routes` }
        </Link>
      </h3>
      {gradeData.length > 0 && (
        <div ref={chartRef} className="grade-histogram__chart">
          {layout && (
            <svg
              width={width}
              height={CHART_HEIGHT}
              role="img"
              aria-label={`Routes per grade: ${summary}`}
            >
              {layout.ticks.map((tick) => (
                <g key={tick.value} className="grade-histogram__tick">
                  <line x1={MARGIN.left} x2={width - MARGIN.right} y1={tick.y} y2={tick.y} />
                  <text x={MARGIN.left - TICK_LABEL_GAP} y={tick.y} dy="0.32em" textAnchor="end">
                    {tick.value}
                  </text>
                </g>
              ))}
              {layout.bars.map((bar) => (
                <g key={bar.grade} className="grade-histogram__bar">
                  <title>{`${bar.grade}: ${bar.count} ${bar.count === 1 ? 'route' : 'routes'}`}</title>
                  <rect x={bar.x} y={bar.y} width={bar.width} height={bar.height} fill={bar.fill} />
                  <text
                    className="grade-histogram__count"
                    x={bar.center}
                    y={bar.y - COUNT_LABEL_GAP}
                    textAnchor="middle"
                  >
                    {bar.count}
                  </text>
                  <text
                    className="grade-histogram__grade"
                    x={bar.center}
                    y={gradeLabelY}
                    textAnchor="end"
                    transform={`rotate(${GRADE_LABEL_ANGLE} ${bar.center} ${gradeLabelY})`}
                  >
                    {bar.grade}
                  </text>
                </g>
              ))}
            </svg>
          )}
        </div>
      )}
    </div>
  );
};

export default GradeHistogram;
