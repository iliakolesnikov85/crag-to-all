import React, { useMemo } from 'react';
import { barY, defineChart, text } from '@tanstack/charts';
import { Chart } from '@tanstack/charts/react';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { tooltip } from '@tanstack/charts/tooltip';
import { Link } from 'react-router';
import { useCrag } from '../../context/CragContext';
import { getBaseGrade, getGradeColor } from '../../utils/routes/grades';
import './GradeHistogram.scss';

const CHART_HEIGHT = 300;
const Y_TICK_COUNT = 5;

interface GradeCount {
  grade: string;
  count: number;
}

interface GradeHistogramProps {
  gradeData: GradeCount[];
  title?: string;
}

/** Whole-number y ticks: a route count is never fractional. */
function integerTicks(maxCount: number): number[] {
  return scaleLinear()
    .domain([0, maxCount])
    .nice(Y_TICK_COUNT)
    .ticks(Y_TICK_COUNT)
    .filter(Number.isInteger);
}

function createGradeChart(gradeData: GradeCount[]) {
  const maxCount = Math.max(...gradeData.map((row) => row.count));
  const grades = gradeData.map((row) => row.grade);

  return defineChart({
    marks: [
      barY(gradeData, {
        x: 'grade',
        y: 'count',
        fill: (row) => getGradeColor(getBaseGrade(row.grade)),
      }),
      text(gradeData, { x: 'grade', y: 'count', text: 'count', dy: -10 }),
    ],
    scales: {
      x: {
        // A fixed domain keeps the grade order that getGradeCounts sorted.
        scale: () => scaleBand<string>().domain(grades).padding(0.18),
        axis: { tickLabels: { rotate: -30, thin: false } },
      },
      y: {
        scale: scaleLinear,
        nice: Y_TICK_COUNT,
        grid: true,
        axis: { ticks: { values: integerTicks(maxCount), format: String } },
      },
    },
    tooltip: {
      use: tooltip,
      // The bar and its count label share a grade, so the first point is enough.
      content: ([point]) => ({
        title: point.datum.grade,
        rows: [{ label: 'Routes', value: String(point.datum.count) }],
      }),
    },
  });
}

const GradeHistogram: React.FC<GradeHistogramProps> = ({ gradeData, title }) => {
  const { getUrl } = useCrag();
  const chart = useMemo(
    () => (gradeData.length > 0 ? createGradeChart(gradeData) : null),
    [gradeData],
  );

  return (
    <div className="grade-histogram">
      <h3 className="grade-histogram__title">
        <Link to={getUrl(`routes`)} className="grade-histogram__title">
          {title || `${gradeData.reduce((acc, curr) => acc + curr.count, 0)} Routes` }
        </Link>
      </h3>
      {chart && (
        <Chart definition={chart} height={CHART_HEIGHT} ariaLabel="Routes per grade" />
      )}
    </div>
  );
};

export default GradeHistogram;
