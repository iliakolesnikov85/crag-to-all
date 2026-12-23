import { useMemo } from 'react';
import Slider from 'rc-slider';
import 'rc-slider/assets/index.css';
import './GradeRangeSlider.scss';

interface GradeRangeSliderProps {
  /** Base grades from easiest to hardest, one mark each. */
  grades: readonly string[];
  /** Indexes into `grades` of the easiest and the hardest grade kept. */
  value: [number, number];
  onChange: (range: [number, number]) => void;
}

/** Two handles on the grade scale: the easiest and the hardest grade to show. */
function GradeRangeSlider({ grades, value, onChange }: GradeRangeSliderProps) {
  const marks = useMemo(
    () => Object.fromEntries(grades.map((grade, index) => [index, grade])),
    [grades],
  );
  const valueText = (index: number) => grades[index] ?? String(index);

  return (
    <div className="grade-slider-container">
      <div className="slider-wrapper">
        <Slider
          range
          min={0}
          max={grades.length - 1}
          value={value}
          onChange={(next) => {
            if (Array.isArray(next)) onChange([next[0], next[1]]);
          }}
          marks={marks}
          step={null}
          allowCross={false}
          className="grade-slider"
          ariaLabelForHandle={['Minimum grade', 'Maximum grade']}
          ariaValueTextFormatterForHandle={[valueText, valueText]}
        />
      </div>
    </div>
  );
}

export default GradeRangeSlider;
