import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CragContext } from '../../context/CragContext';
import GradeHistogram from './GradeHistogram';

const cragValue = {
  crag: { id: 'test-crag', cragName: 'Test Crag', published: true },
  getUrl: (url: string) => `/crag/test-crag/${url}`,
};

const CHART_NAME = /^Routes per grade/;

function renderHistogram(gradeData: { grade: string; count: number }[]) {
  return render(
    <MemoryRouter>
      <CragContext.Provider value={cragValue}>
        <GradeHistogram gradeData={gradeData} />
      </CragContext.Provider>
    </MemoryRouter>,
  );
}

function barHeights(chart: HTMLElement): number[] {
  return [...chart.querySelectorAll('rect')].map((bar) => Number(bar.getAttribute('height')));
}

describe('GradeHistogram', () => {
  it('links the route total to the routes page', () => {
    renderHistogram([
      { grade: '6A', count: 2 },
      { grade: '6B', count: 3 },
    ]);

    expect(screen.getByRole('link', { name: '5 Routes' })).toHaveAttribute(
      'href',
      '/crag/test-crag/routes',
    );
  });

  it('names the chart with every grade and its count', () => {
    renderHistogram([
      { grade: '6A', count: 2 },
      { grade: '6B', count: 3 },
    ]);

    expect(screen.getByRole('img', { name: 'Routes per grade: 6A 2, 6B 3' })).toBeInTheDocument();
  });

  it('draws one bar per grade in its grade color, with grade labels and counts', () => {
    renderHistogram([
      { grade: '6A', count: 2 },
      { grade: '6B', count: 3 },
    ]);

    const chart = screen.getByRole('img', { name: CHART_NAME });
    const fills = [...chart.querySelectorAll('rect')].map((bar) => bar.getAttribute('fill'));
    expect(fills).toEqual(['#FFD600', '#43A047']);
    expect(within(chart).getByText('6A')).toBeInTheDocument();
    expect(within(chart).getByText('6B')).toBeInTheDocument();
    expect(within(chart).getAllByText('3').length).toBeGreaterThan(0);
  });

  it('draws bars in proportion to their counts', () => {
    renderHistogram([
      { grade: '6A', count: 1 },
      { grade: '6B', count: 4 },
    ]);

    const [short, tall] = barHeights(screen.getByRole('img', { name: CHART_NAME }));
    expect(short).toBeGreaterThan(0);
    expect(tall).toBeCloseTo(short * 4);
  });

  it('titles each bar with its grade and route count for the hover tooltip', () => {
    renderHistogram([
      { grade: '6A', count: 1 },
      { grade: '6B', count: 3 },
    ]);

    const chart = screen.getByRole('img', { name: CHART_NAME });
    const titles = [...chart.querySelectorAll('title')].map((title) => title.textContent);
    expect(titles).toEqual(['6A: 1 route', '6B: 3 routes']);
  });

  it('shows only whole-number y ticks', () => {
    renderHistogram([{ grade: '6A', count: 3 }]);

    const chart = screen.getByRole('img', { name: CHART_NAME });
    expect(within(chart).getByText('1')).toBeInTheDocument();
    expect(within(chart).queryByText('0.5')).not.toBeInTheDocument();
    expect(within(chart).queryByText('2.5')).not.toBeInTheDocument();
  });

  it('shows only the heading when there are no routes', () => {
    renderHistogram([]);

    expect(screen.getByRole('link', { name: '0 Routes' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: CHART_NAME })).not.toBeInTheDocument();
  });
});
