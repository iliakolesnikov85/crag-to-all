import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { setAuthAccount } from '../../auth/session';
import type { MapPlacementMode } from '../../components/map/MapToolbar';
import { CragContext } from '../../context/CragContext';
import { FilterContext, useFilter, useFilterState } from '../../context/FilterContext';
import { signInTestUser } from '../../test/authAccount';
import { SAMPLE_CRAG_ID, sampleCragData } from '../../test/fixtures/cragData';
import type { CragData, Route, Sector } from '../../types';
import MapPage from './MapPage';

vi.mock('../../components/map/MapWidget', () => ({
  default: ({
    cragData,
    placement,
    onPlacementChange,
    onSectorCreated,
  }: {
    cragData: CragData;
    placement: MapPlacementMode | null;
    onPlacementChange(placement: MapPlacementMode | null): void;
    onSectorCreated?: (sector: Sector) => void;
  }) => (
    <div>
      <div data-testid="map-widget">
        {cragData.sectors.map((sector) => sector.name).join('|')}
      </div>
      <div data-testid="placement">{placement ?? 'none'}</div>
      <button type="button" onClick={() => onPlacementChange(null)}>
        Place pin
      </button>
      <button
        type="button"
        onClick={() => onSectorCreated?.({
          id: 'north',
          name: 'North Wall',
          version: 1,
          geo: { lat: 1, lon: 2 },
          routes: [],
          images: [],
        })}
      >
        Create sector
      </button>
    </div>
  ),
}));

const editableCrag = {
  crag: { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', source: 'explorer' as const, published: true },
  getUrl: (url: string) => `/${url}`,
};

function FilterHarness({ children }: { children: ReactNode }) {
  const filter = useFilterState();
  return <FilterContext.Provider value={filter}>{children}</FilterContext.Provider>;
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderMap(initialEntry = '/map') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <CragContext.Provider value={editableCrag}>
        <FilterHarness>
          <MapPage cragData={sampleCragData} />
          <LocationProbe />
        </FilterHarness>
      </CragContext.Provider>
    </MemoryRouter>,
  );
}

describe('MapPage', () => {
  it('locks document scroll while mounted and unlocks on leave', () => {
    const { unmount } = renderMap();

    expect(document.documentElement).toHaveClass('scroll-locked');
    unmount();
    expect(document.documentElement).not.toHaveClass('scroll-locked');
  });

  it('passes filtered sectors through to the map', () => {
    renderMap();

    expect(screen.getByTestId('map-widget')).toHaveTextContent('Main Wall|Empty Sector');

    fireEvent.change(screen.getByLabelText('Search routes or sectors'), {
      target: { value: 'classic' },
    });

    expect(screen.getByTestId('map-widget')).toHaveTextContent('Main Wall');
    expect(screen.getByTestId('map-widget')).not.toHaveTextContent('Empty Sector');
  });

  it('resets filters when a sector is created so the new pin stays on the map', () => {
    const wallRoutes: Route[] = [
      {
        id: 'classic',
        name: 'Classic',
        grade: '6A+',
        sectorName: 'Main Wall',
        description: '',
        tags: [],
        images: [],
      },
      {
        id: 'pump',
        name: 'Pump',
        grade: '6B',
        sectorName: 'Main Wall',
        description: '',
        tags: [],
        images: [],
      },
      {
        id: 'hard',
        name: 'Hard',
        grade: '6C',
        sectorName: 'Main Wall',
        description: '',
        tags: [],
        images: [],
      },
    ];
    const sectors: Sector[] = [
      { name: 'Main Wall', geo: { lat: 1, lon: 2 }, routes: wallRoutes, images: [] },
      { name: 'Empty Sector', geo: { lat: 3, lon: 4 }, routes: [], images: [] },
    ];

    function GradeProbe() {
      const filter = useFilter();
      return (
        <>
          <button type="button" onClick={() => filter.setGradeRange([2, 2])}>
            Narrow grades
          </button>
          <div data-testid="filter-probe">
            {`${filter.gradeRange[0]}-${filter.gradeRange[1]}|${filter.textFilter}|${filter.hideSectorsWithoutRoutes}|${filter.hideUnknownGrades}`}
          </div>
        </>
      );
    }

    function Harness() {
      const [cragData, setCragData] = useState<CragData>({
        ...sampleCragData,
        sectors,
      });
      return (
        <FilterHarness>
          <GradeProbe />
          <MapPage
            cragData={cragData}
            onSectorCreated={(sector) => {
              setCragData((current) => ({
                ...current,
                sectors: [...current.sectors, sector],
              }));
            }}
          />
        </FilterHarness>
      );
    }

    render(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('filter-probe')).toHaveTextContent('0-2||false|false');
    expect(screen.getByTestId('map-widget')).toHaveTextContent('Main Wall|Empty Sector');

    fireEvent.click(screen.getByRole('button', { name: 'Narrow grades' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hide sectors without routes' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hide ? grade' }));
    fireEvent.change(screen.getByLabelText('Search routes or sectors'), {
      target: { value: 'hard' },
    });

    expect(screen.getByTestId('map-widget')).toHaveTextContent('Main Wall');
    expect(screen.getByTestId('map-widget')).not.toHaveTextContent('Empty Sector');

    fireEvent.click(screen.getByRole('button', { name: 'Create sector' }));

    expect(screen.getByTestId('filter-probe')).toHaveTextContent('0-2||false|false');
    expect(screen.getByLabelText('Search routes or sectors')).toHaveValue('');
    expect(screen.getByTestId('map-widget')).toHaveTextContent('Main Wall|Empty Sector|North Wall');
  });

  it('shows Add sector next to Filters only to editors', () => {
    renderMap();
    expect(screen.queryByRole('button', { name: 'Add sector' })).not.toBeInTheDocument();

    act(() => {
      signInTestUser();
    });

    expect(screen.getByRole('button', { name: 'Add sector' })).toBeInTheDocument();
  });

  it('toggles sector placement on the map from the Add sector button', () => {
    signInTestUser();
    renderMap();
    expect(screen.getByTestId('placement')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'Add sector' }));

    expect(screen.getByTestId('placement')).toHaveTextContent('sector');
    // A toggle keeps its name; only the hover hint says a press cancels.
    const pressed = screen.getByRole('button', { name: 'Add sector' });
    expect(pressed).toHaveAttribute('aria-pressed', 'true');
    expect(pressed).toHaveAttribute('title', 'Cancel adding sector');

    fireEvent.click(pressed);

    expect(screen.getByTestId('placement')).toHaveTextContent('none');
    expect(screen.getByRole('button', { name: 'Add sector' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('resets the button when the map ends placement', () => {
    signInTestUser();
    renderMap();

    fireEvent.click(screen.getByRole('button', { name: 'Add sector' }));
    fireEvent.click(screen.getByRole('button', { name: 'Place pin' }));

    expect(screen.getByTestId('placement')).toHaveTextContent('none');
    expect(screen.getByRole('button', { name: 'Add sector' })).toBeInTheDocument();
  });

  it('starts sector placement from ?add=sector and removes the parameter', () => {
    signInTestUser();
    renderMap('/map?add=sector');

    expect(screen.getByTestId('placement')).toHaveTextContent('sector');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/map$/);
  });

  it('keeps ?add=sector until edit rights arrive', () => {
    setAuthAccount(null);
    renderMap('/map?add=sector');

    expect(screen.getByTestId('placement')).toHaveTextContent('none');
    expect(screen.getByTestId('location')).toHaveTextContent('/map?add=sector');

    act(() => {
      signInTestUser();
    });

    expect(screen.getByTestId('placement')).toHaveTextContent('sector');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/map$/);
  });
});
