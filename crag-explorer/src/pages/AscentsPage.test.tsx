import type { AscentRouteView, AscentView } from '@crag-to-all/shared-crag';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAscent, listMyAscents } from '../api/ascents';
import { setAuthPending } from '../auth/session';
import { AppOnlineProvider } from '../context/AppOnlineContext';
import { signInTestUser } from '../test/authAccount';
import { chooseConfirm, mockMobileLayout, setNavigatorOnLine, withQueryClient } from '../test/helpers';
import { getCragTopoThumbUrl } from '../utils/storage/firebaseStorage';
import AscentsPage from './AscentsPage';

vi.mock('../api/ascents', () => ({
  listMyAscents: vi.fn(),
  createAscent: vi.fn(),
  updateAscent: vi.fn(),
  deleteAscent: vi.fn(),
}));

function ascent(id: string, fields: Partial<AscentView>, route: Partial<AscentRouteView>): AscentView {
  const date = fields.date ?? '2026-11-01';
  return {
    id,
    date,
    type: 'redpoint',
    gradeOpinion: '6A',
    createdAt: `${date}T18:00:00.000Z`,
    updatedAt: `${date}T18:00:00.000Z`,
    ...fields,
    route: {
      id: `route-${id}`,
      name: id,
      grade: '6A',
      type: 'Boulder',
      sectorId: 's1',
      sectorName: 'Main Wall',
      cragId: 'shulaveri',
      cragName: 'Shulaveri',
      ...route,
    },
  };
}

const ocelot = ascent('a1', { date: '2026-11-28', type: 'redpoint', rating: 1 }, {
  name: 'Ocelot',
  grade: '6B+',
  topoImageFile: 'ocelot.webp',
});
const grayFox = ascent('a2', { date: '2026-11-20', type: 'flash' }, {
  name: 'Gray Fox',
  grade: '6C+',
  sectorName: 'Fox Wall',
});
const classic = ascent('a3', { date: '2026-10-05', type: 'onsight' }, {
  name: 'Classic',
  grade: '6a',
  type: 'Sport',
  cragId: 'roshka',
  cragName: 'Roshka',
});
const logbook = [ocelot, grayFox, classic];

function renderPage() {
  return render(
    withQueryClient(
      <AppOnlineProvider>
        <MemoryRouter initialEntries={['/me/ascents']}>
          <AscentsPage />
        </MemoryRouter>
      </AppOnlineProvider>,
    ),
  );
}

async function renderLogbook(list: AscentView[] = logbook) {
  vi.mocked(listMyAscents).mockResolvedValue(list);
  act(() => {
    signInTestUser();
  });
  renderPage();
  return screen.findByRole('table');
}

function routeNames(table: HTMLElement): string[] {
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('.ascents-table__route-name')?.textContent ?? '');
}

function openRowMenu(name: string, date: string) {
  fireEvent.click(screen.getByRole('button', { name: `Options for your ascent of ${name} on ${date}` }));
}

beforeEach(() => {
  vi.mocked(listMyAscents).mockResolvedValue([]);
});

afterEach(() => {
  vi.mocked(listMyAscents).mockReset();
  vi.mocked(deleteAscent).mockReset();
});

describe('AscentsPage', () => {
  it('asks a signed-out visitor to sign in and loads nothing', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Ascents' })).toBeInTheDocument();
    expect(screen.getByText('Sign in to see your ascents.')).toBeInTheDocument();
    expect(listMyAscents).not.toHaveBeenCalled();
  });

  it('waits for sign-in to settle', () => {
    act(() => {
      setAuthPending();
    });
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading...');
    expect(screen.queryByText('Sign in to see your ascents.')).not.toBeInTheDocument();
  });

  it('lists each ascent with its topo, links, stars, and ascent type', async () => {
    const table = await renderLogbook();

    expect(screen.getByText('3 ascents')).toBeInTheDocument();
    expect(routeNames(table)).toEqual(['Ocelot', 'Gray Fox', 'Classic']);
    const [first] = within(table).getAllByRole('row').slice(1);
    expect(within(first).getByRole('link', { name: 'Ocelot' })).toHaveAttribute('href', '/shulaveri/sector/main%20wall/ocelot');
    expect(within(first).getByRole('link', { name: 'Main Wall' })).toHaveAttribute('href', '/shulaveri/sector/main%20wall');
    expect(within(first).getByRole('link', { name: 'Shulaveri' })).toHaveAttribute('href', '/shulaveri');
    expect(first.querySelector('img')).toHaveAttribute('src', getCragTopoThumbUrl('shulaveri', 'ocelot.webp'));
    expect(within(first).getByRole('img', { name: 'Rating 1 out of 3' })).toBeInTheDocument();
    expect(within(first).getByText('6B+')).toBeInTheDocument();
    expect(within(first).getByText('Boulder')).toBeInTheDocument();
    expect(within(first).getByText('2026-11-28')).toBeInTheDocument();
    expect(within(first).getByText('Red point')).toBeInTheDocument();
  });

  it('shows the stars in their own cell on a phone, not next to the name', async () => {
    const restoreLayout = mockMobileLayout();
    try {
      const table = await renderLogbook();
      const [first] = within(table).getAllByRole('row').slice(1);
      const stars = within(first).getByRole('img', { name: 'Rating 1 out of 3' });

      expect(stars.closest('td')).toHaveClass('ascents-table__rating');
      expect(within(first).getByText('Boulder')).toBeInTheDocument();
    } finally {
      restoreLayout();
    }
  });

  it('searches route, sector, and crag names', async () => {
    const table = await renderLogbook();
    const search = screen.getByRole('textbox', { name: 'Search routes, sectors or crags' });

    fireEvent.change(search, { target: { value: 'fox wall' } });
    expect(routeNames(table)).toEqual(['Gray Fox']);
    expect(screen.getByText('1 of 3 ascents')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'roshka' } });
    expect(routeNames(table)).toEqual(['Classic']);

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(routeNames(table)).toHaveLength(3);
  });

  it('filters by route type, ascent type, and days, counts the filters, and resets them', async () => {
    const table = await renderLogbook();
    const toggle = screen.getByRole('button', { name: 'Filters' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Boulder' }));
    expect(routeNames(table)).toEqual(['Ocelot', 'Gray Fox']);

    fireEvent.click(screen.getByRole('button', { name: 'Flash' }));
    expect(routeNames(table)).toEqual(['Gray Fox']);

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-21' } });
    expect(routeNames(table)).toEqual([]);
    expect(screen.getByText('No ascents match these filters.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filters (3)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(routeNames(table)).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  });

  it('shows the grade slider across the logbook\'s grades', async () => {
    await renderLogbook();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    expect(screen.getByRole('slider', { name: 'Minimum grade' })).toHaveAttribute('aria-valuetext', '6A');
    expect(screen.getByRole('slider', { name: 'Maximum grade' })).toHaveAttribute('aria-valuetext', '6C');
  });

  it('sorts by a column, and the other way on a second click', async () => {
    const table = await renderLogbook();
    const dateHeader = screen.getByRole('columnheader', { name: 'Ascent date' });
    expect(dateHeader).toHaveAttribute('aria-sort', 'descending');

    fireEvent.click(screen.getByRole('button', { name: 'Grade' }));
    expect(routeNames(table)).toEqual(['Classic', 'Ocelot', 'Gray Fox']);
    expect(screen.getByRole('columnheader', { name: 'Grade' })).toHaveAttribute('aria-sort', 'ascending');
    expect(dateHeader).not.toHaveAttribute('aria-sort');

    fireEvent.click(screen.getByRole('button', { name: 'Grade' }));
    expect(routeNames(table)).toEqual(['Gray Fox', 'Ocelot', 'Classic']);

    // One crag: the newer ascent first.
    fireEvent.click(screen.getByRole('button', { name: 'Crag' }));
    expect(routeNames(table)).toEqual(['Classic', 'Ocelot', 'Gray Fox']);
  });

  it('sorts from Filters as the column headers do, for narrow screens', async () => {
    const table = await renderLogbook();
    const sortBy = screen.getByLabelText('Sort by');
    expect(sortBy).toHaveValue('date');
    expect(screen.getByRole('button', { name: 'Descending' })).toBeInTheDocument();

    fireEvent.change(sortBy, { target: { value: 'grade' } });
    expect(routeNames(table)).toEqual(['Classic', 'Ocelot', 'Gray Fox']);
    expect(screen.getByRole('columnheader', { name: 'Grade' })).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(screen.getByRole('button', { name: 'Ascending' }));
    expect(routeNames(table)).toEqual(['Gray Fox', 'Ocelot', 'Classic']);
    expect(screen.getByRole('button', { name: 'Descending' })).toBeInTheDocument();

    // A click on a header shows in the menu.
    fireEvent.click(screen.getByRole('button', { name: 'Route' }));
    expect(sortBy).toHaveValue('route');
  });

  it('opens Edit ascent from a row menu', async () => {
    await renderLogbook();

    openRowMenu('Ocelot', '2026-11-28');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit ascent' });
    expect(within(dialog).getByLabelText('Date')).toHaveValue('2026-11-28');
    expect(within(dialog).queryByRole('button', { name: 'Log another ascent' })).not.toBeInTheDocument();
  });

  it('deletes an ascent once confirmed', async () => {
    vi.mocked(deleteAscent).mockResolvedValue(undefined);
    const table = await renderLogbook();

    openRowMenu('Gray Fox', '2026-11-20');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    chooseConfirm('Delete ascent', 'Delete');

    await waitFor(() => {
      expect(routeNames(table)).toEqual(['Ocelot', 'Classic']);
    });
    expect(deleteAscent).toHaveBeenCalledWith('a2');
    expect(screen.getByText('2 ascents')).toBeInTheDocument();
  });

  it('explains a delete that fails and keeps the row', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(deleteAscent).mockRejectedValue(new Error('Server is down'));
    const table = await renderLogbook();

    openRowMenu('Gray Fox', '2026-11-20');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    chooseConfirm('Delete ascent', 'Delete');

    expect(await screen.findByRole('alert')).toHaveTextContent('Server is down');
    expect(routeNames(table)).toHaveLength(3);
    error.mockRestore();
  });

  it('shows an ascent of a removed route without links, and offers only Delete', async () => {
    const gone = ascent('a9', { date: '2026-08-01' }, { id: null, sectorId: null, name: 'Old Line' });
    const table = await renderLogbook([gone]);

    const [row] = within(table).getAllByRole('row').slice(1);
    expect(within(row).getByText('Route removed')).toBeInTheDocument();
    expect(within(row).queryByRole('link', { name: 'Old Line' })).not.toBeInTheDocument();
    expect(within(row).queryByRole('img', { name: '' })).not.toBeInTheDocument();

    openRowMenu('Old Line', '2026-08-01');
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Delete']);
  });

  it('says when the logbook is empty', async () => {
    vi.mocked(listMyAscents).mockResolvedValue([]);
    act(() => {
      signInTestUser();
    });
    renderPage();

    expect(await screen.findByText('No ascents yet. Log one with the checkmark on a route.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('says the logbook needs a connection when offline', () => {
    setNavigatorOnLine(false);
    act(() => {
      signInTestUser();
    });
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Your ascents load when you are online.');
    expect(listMyAscents).not.toHaveBeenCalled();
  });

  it('explains a failed load and tries again', async () => {
    const error = new Error('Failed to load your ascents (500)');
    vi.mocked(listMyAscents).mockRejectedValueOnce(error).mockResolvedValue(logbook);
    act(() => {
      signInTestUser();
    });
    renderPage();

    const alert = await screen.findByRole('alert', undefined, { timeout: 5000 });
    expect(alert).toHaveTextContent('Failed to load your ascents (500)');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
