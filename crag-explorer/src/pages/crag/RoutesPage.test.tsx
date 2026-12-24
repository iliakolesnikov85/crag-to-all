import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSector } from '../../api/client';
import { setAuthAccount } from '../../auth/session';
import { signInTestUser } from '../../test/authAccount';
import { CragContext } from '../../context/CragContext';
import { FilterContext, useFilterState } from '../../context/FilterContext';
import { SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE, sampleCragData } from '../../test/fixtures/cragData';
import { mockMobileLayout, setNavigatorOnLine, withQueryClient } from '../../test/helpers';
import type { Sector } from '../../types';
import { getCragTopoThumbUrl } from '../../utils/storage/firebaseStorage';
import RoutesPage from './RoutesPage';

vi.mock('../../api/client', () => ({
  patchSector: vi.fn(),
}));

vi.mock('../../api/ascents', () => ({
  listMyAscents: vi.fn(async () => []),
  createAscent: vi.fn(),
  updateAscent: vi.fn(),
  deleteAscent: vi.fn(),
}));

const cragValue = {
  crag: { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', published: true },
  getUrl: (url: string) => `/${url}`,
};

function withClassicVideo(): Sector[] {
  return sampleCragData.sectors.map((sector) => ({
    ...sector,
    routes: sector.routes.map((route) =>
      route.name === 'Classic'
        ? {
          ...route,
          videos: [{ url: 'https://www.youtube.com/embed/abc', addedBy: 'Ada' }],
        }
        : route,
    ),
  }));
}

function FilterHarness({ children }: { children: ReactNode }) {
  const filter = useFilterState();
  return <FilterContext.Provider value={filter}>{children}</FilterContext.Provider>;
}

const readOnlyCrag = {
  crag: { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', source: 'external' as const, published: true },
  getUrl: (url: string) => `/${url}`,
};

function withIds(sectors: Sector[]): Sector[] {
  return sectors.map((sector) => ({
    ...sector,
    id: sector.name === 'Main Wall' ? 'sector-1' : 'sector-2',
    version: 2,
  }));
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderRoutes(
  sectors: Sector[] = sampleCragData.sectors,
  crag: typeof cragValue | typeof readOnlyCrag = cragValue,
) {
  return render(
    withQueryClient(
      <MemoryRouter initialEntries={['/routes']}>
        <CragContext.Provider value={crag}>
          <FilterHarness>
            <RoutesPage sectors={sectors} />
            <LocationProbe />
          </FilterHarness>
        </CragContext.Provider>
      </MemoryRouter>,
    ),
  );
}

describe('RoutesPage', () => {
  it('lists routes and empty-sector placeholders with sector links', () => {
    renderRoutes();

    expect(screen.getByRole('link', { name: 'Classic' })).toHaveAttribute(
      'href',
      '/sector/main%20wall/classic',
    );
    expect(screen.getByRole('link', { name: 'Mystery' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '(no routes)' })).toHaveAttribute(
      'href',
      '/sector/empty%20sector',
    );
    expect(screen.getAllByRole('link', { name: 'Main Wall' }).length).toBeGreaterThan(0);
  });

  it('adds a beta-video link when a route has videos', () => {
    renderRoutes(withClassicVideo());

    expect(screen.getByTitle('Watch beta videos')).toHaveAttribute(
      'href',
      '/beta-videos/main%20wall/classic',
    );
  });

  it("shows each route's first topo as a thumbnail on wide screens only", () => {
    const rowOf = (name: string) => screen.getByRole('link', { name }).closest('tr');
    const { unmount } = renderRoutes();

    expect(rowOf('Classic')?.querySelector('img')).toHaveAttribute(
      'src',
      getCragTopoThumbUrl(SAMPLE_CRAG_ID, SAMPLE_IMAGE_FILE),
    );
    // A route on no topo keeps an empty square, so the names stay lined up.
    expect(rowOf('Mystery')?.querySelector('img')).toBeNull();
    expect(rowOf('Mystery')?.querySelector('.topo-thumb')).not.toBeNull();
    // So does a sector with no routes and no topo.
    expect(rowOf('(no routes)')?.querySelector('img')).toBeNull();
    expect(rowOf('(no routes)')?.querySelector('.topo-thumb')).not.toBeNull();
    unmount();

    // A sector with no routes shows its first topo.
    const { unmount: unmountTopoSector } = renderRoutes(
      sampleCragData.sectors.map((sector) =>
        sector.routes.length === 0 ? { ...sector, images: [{ imageFile: 'empty.webp' }] } : sector,
      ),
    );
    expect(rowOf('(no routes)')?.querySelector('img')).toHaveAttribute(
      'src',
      getCragTopoThumbUrl(SAMPLE_CRAG_ID, 'empty.webp'),
    );
    unmountTopoSector();

    const restoreLayout = mockMobileLayout();
    try {
      renderRoutes();
      expect(rowOf('Classic')?.querySelector('.topo-thumb')).toBeNull();
      expect(rowOf('Mystery')?.querySelector('.topo-thumb')).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it('shows no-routes when the search matches nothing', () => {
    renderRoutes();

    fireEvent.change(screen.getByLabelText('Search routes or sectors'), {
      target: { value: 'zzzz' },
    });

    expect(screen.getByText('No routes found')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Classic' })).not.toBeInTheDocument();
  });

  it('sorts by name when the Name header is clicked', () => {
    renderRoutes();

    fireEvent.click(screen.getByRole('columnheader', { name: 'Name' }));

    const names = screen.getAllByRole('link').map((link) => link.textContent);
    const classic = names.indexOf('Classic');
    const mystery = names.indexOf('Mystery');
    expect(classic).toBeGreaterThan(-1);
    expect(mystery).toBeGreaterThan(classic);

    fireEvent.click(screen.getByRole('columnheader', { name: 'Name' }));
    const reversed = screen.getAllByRole('link').map((link) => link.textContent);
    expect(reversed.indexOf('Mystery')).toBeLessThan(reversed.indexOf('Classic'));
  });

  it('sorts from Filters as the column headers do, for narrow screens', () => {
    renderRoutes();
    const names = () => screen.getAllByRole('link')
      .map((link) => link.textContent)
      .filter((name) => name === 'Classic' || name === 'Mystery');
    const sortBy = screen.getByLabelText('Sort by');
    expect(sortBy).toHaveValue('grade');
    expect(within(sortBy).queryByRole('option', { name: 'Ascents' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descending' })).toBeInTheDocument();

    fireEvent.change(sortBy, { target: { value: 'name' } });
    expect(names()).toEqual(['Classic', 'Mystery']);
    expect(screen.getByRole('button', { name: 'Ascending' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ascending' }));
    expect(names()).toEqual(['Mystery', 'Classic']);

    // A click on a header shows in the menu.
    fireEvent.click(screen.getByRole('columnheader', { name: 'Sector' }));
    expect(sortBy).toHaveValue('sectorName');
  });

  it('shows and sorts by ascent counts, and has no Ascents column without counts', () => {
    const counted = sampleCragData.sectors.map((sector) => ({
      ...sector,
      routes: sector.routes.map((route) => ({ ...route, ascentCount: route.name === 'Classic' ? 2 : 7 })),
    }));
    const { unmount } = renderRoutes(counted);

    const routeOrder = () => screen.getAllByRole('link')
      .map((link) => link.textContent)
      .filter((name) => name === 'Classic' || name === 'Mystery');
    const countOf = (name: string) => {
      const row = screen.getByRole('link', { name }).closest('tr');
      return row?.querySelector('.ascents-cell')?.textContent;
    };
    expect(countOf('Classic')).toBe('2');
    expect(countOf('Mystery')).toBe('7');
    fireEvent.click(screen.getByRole('columnheader', { name: 'Ascents' }));
    expect(routeOrder()).toEqual(['Classic', 'Mystery']);
    fireEvent.click(screen.getByRole('columnheader', { name: 'Ascents' }));
    expect(routeOrder()).toEqual(['Mystery', 'Classic']);
    unmount();

    renderRoutes();
    expect(screen.queryByText('Ascents')).not.toBeInTheDocument();
  });
});

describe('RoutesPage options', () => {
  beforeEach(() => {
    signInTestUser();
    vi.mocked(patchSector).mockReset();
  });

  it('shows row options after sign-in', () => {
    setAuthAccount(null);
    renderRoutes();
    expect(screen.queryByRole('button', { name: 'Options for Classic' })).not.toBeInTheDocument();

    act(() => {
      signInTestUser();
    });

    expect(screen.getByRole('button', { name: 'Options for Classic' })).toBeInTheDocument();
  });

  it('offers route and sector edits from the last column', () => {
    renderRoutes();

    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
    const classic = screen.getByRole('link', { name: 'Classic' }).closest('tr');
    if (!(classic instanceof HTMLElement)) throw new Error('Missing Classic row');
    expect(classic.querySelectorAll('td')).toHaveLength(5);
    const actions = within(classic.querySelectorAll('td')[4] as HTMLElement).getAllByRole('button');
    expect(actions.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Log an ascent of Classic',
      'Options for Classic',
    ]);
    expect(screen.queryByRole('menuitem', { name: 'Edit route details' })).not.toBeInTheDocument();

    fireEvent.click(within(classic).getByRole('button', { name: 'Options for Classic' }));

    expect(screen.getByRole('menuitem', { name: 'Edit route details' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Edit sector details' })).toBeInTheDocument();
  });

  it('offers only sector details for an empty sector', () => {
    renderRoutes();

    fireEvent.click(screen.getByRole('button', { name: 'Options for Empty Sector' }));

    expect(screen.getByRole('menuitem', { name: 'Edit sector details' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Edit route details' })).not.toBeInTheDocument();
  });

  it('keeps only the checkmark when the crag cannot be edited', () => {
    renderRoutes(sampleCragData.sectors, readOnlyCrag);

    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log an ascent of Classic' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Options for Classic' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add sector' })).not.toBeInTheDocument();
  });

  it('shows no checkmark on an empty sector row', () => {
    renderRoutes();

    const empty = screen.getByRole('link', { name: '(no routes)' }).closest('tr');
    if (!(empty instanceof HTMLElement)) throw new Error('Missing empty sector row');
    expect(within(empty).queryByRole('button', { name: /ascent/ })).not.toBeInTheDocument();
    expect(within(empty).getByRole('button', { name: 'Options for Empty Sector' })).toBeInTheDocument();
  });

  it('hides the checkmarks offline, but keeps the column, where an open ascent modal lives', () => {
    setNavigatorOnLine(false);
    const { unmount } = renderRoutes();

    expect(screen.queryByRole('button', { name: 'Log an ascent of Classic' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Options for Classic' })).toBeInTheDocument();

    unmount();
    renderRoutes(sampleCragData.sectors, readOnlyCrag);

    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log an ascent of Classic' })).not.toBeInTheDocument();
  });

  it('hides the column for a signed-out visitor on a read-only crag', () => {
    setAuthAccount(null);
    renderRoutes(sampleCragData.sectors, readOnlyCrag);

    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log an ascent of Classic' })).not.toBeInTheDocument();
  });

  it('opens the map in sector placement from Add sector', () => {
    renderRoutes();

    const add = screen.getByRole('button', { name: 'Add sector' });
    expect(add).not.toHaveAttribute('aria-pressed');

    fireEvent.click(add);

    expect(screen.getByTestId('location')).toHaveTextContent('/map?add=sector');
  });

  it('shows an error when the sector cannot be edited', () => {
    renderRoutes();

    fireEvent.click(screen.getByRole('button', { name: 'Options for Classic' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit route details' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This sector cannot be edited because it has no id.',
    );
  });

  it('saves route details from the list', async () => {
    const sectors = withIds(sampleCragData.sectors);
    vi.mocked(patchSector).mockResolvedValue({ ...sectors[0], version: 3 });
    renderRoutes(sectors);

    fireEvent.click(screen.getByRole('button', { name: 'Options for Classic' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit route details' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit route' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Classic');

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Direct' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit route' })).not.toBeInTheDocument();
    });
    expect(patchSector).toHaveBeenCalledWith(SAMPLE_CRAG_ID, 'sector-1', 2, {
      routes: [
        expect.objectContaining({ id: 'Classic', name: 'Direct', grade: '6A+' }),
        sectors[0].routes[1],
      ],
    });
  });

  it('opens route details when the route sector name differs by case', () => {
    const sectors = withIds(sampleCragData.sectors).map((sector) => (
      sector.name === 'Main Wall'
        ? {
          ...sector,
          routes: sector.routes.map((route) => ({ ...route, sectorName: 'main wall' })),
        }
        : sector
    ));
    renderRoutes(sectors);

    fireEvent.click(screen.getByRole('button', { name: 'Options for Classic' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit route details' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit route' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Classic');
  });

  it('shows an error when the route sector name matches no sector', () => {
    const sectors = withIds(sampleCragData.sectors).map((sector) => (
      sector.name === 'Main Wall'
        ? {
          ...sector,
          routes: sector.routes.map((route) => (
            route.name === 'Classic' ? { ...route, sectorName: 'Missing Wall' } : route
          )),
        }
        : sector
    ));
    renderRoutes(sectors);

    fireEvent.click(screen.getByRole('button', { name: 'Options for Classic' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit sector details' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('This sector could not be found.');
  });

  it('opens sector details from the list', () => {
    const sectors = withIds(sampleCragData.sectors).map((sector) => (
      sector.name === 'Main Wall' ? { ...sector, altitude: '1800m' } : sector
    ));
    renderRoutes(sectors);

    fireEvent.click(screen.getByRole('button', { name: 'Options for Classic' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit sector details' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit sector' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Main Wall');
    expect(within(dialog).getByLabelText('Altitude')).toHaveValue('1800');
  });
});
