import type { AuditEntryView, AuditPage as AuditPageBody } from '@crag-to-all/shared-crag';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listAuditEntries } from '../api/audit';
import { listCrags } from '../api/client';
import { setAuthAccount, type AuthAccount } from '../auth/session';
import { AppOnlineProvider } from '../context/AppOnlineContext';
import { signInTestUser } from '../test/authAccount';
import { withQueryClient } from '../test/helpers';
import type { Crag } from '../types';
import AuditPage from './AuditPage';

vi.mock('../api/audit', async () => {
  const actual = await vi.importActual<typeof import('../api/audit')>('../api/audit');
  return { ...actual, listAuditEntries: vi.fn() };
});

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return { ...actual, listCrags: vi.fn() };
});

const crags: Crag[] = [
  { id: 'roshka', cragName: 'Roshka', source: 'explorer', sectorCount: 2, published: true, version: 1 },
  { id: 'other', cragName: 'Other Crag', source: 'explorer', sectorCount: 1, published: true, version: 1 },
];

function entry(id: string, fields: Partial<AuditEntryView> = {}): AuditEntryView {
  return {
    id,
    ts: '2026-12-01T08:00:00.000Z',
    action: 'sector.update',
    actor: { type: 'user', uid: 'owner', email: 'owner@example.com', superadmin: false },
    cragId: 'roshka',
    target: { type: 'sector', id: `sector-${id}`, label: `Sector ${id}` },
    changes: [{ op: 'set', field: 'name', before: 'A', after: 'B' }],
    actorAccount: { email: 'owner@example.com', name: 'Olga Owner' },
    ...fields,
  };
}

function page(entries: AuditEntryView[], nextCursor: string | null = null): AuditPageBody {
  return { entries, nextCursor };
}

function signInOwner(roles: AuthAccount['roles']): void {
  setAuthAccount({
    uid: 'owner',
    email: 'owner@example.com',
    superadmin: false,
    roles,
    getIdToken: async () => 'token',
  });
}

function LocationProbe() {
  const { search } = useLocation();
  return <div data-testid="search">{search}</div>;
}

function renderPage(path = '/admin/audit') {
  return render(
    withQueryClient(
      <AppOnlineProvider>
        <MemoryRouter initialEntries={[path]}>
          <AuditPage />
          <LocationProbe />
        </MemoryRouter>
      </AppOnlineProvider>,
    ),
  );
}

/** The filters and cursor of the latest audit request. */
function lastRequest(): { filters: unknown; cursor: string | null; limit: number } {
  const calls = vi.mocked(listAuditEntries).mock.calls;
  const [filters, cursor, limit] = calls[calls.length - 1];
  return { filters, cursor, limit };
}

describe('AuditPage', () => {
  beforeEach(() => {
    vi.mocked(listCrags).mockReset();
    vi.mocked(listCrags).mockResolvedValue(crags);
    vi.mocked(listAuditEntries).mockReset();
    vi.mocked(listAuditEntries).mockResolvedValue(page([entry('1')]));
  });

  it('is not found for a user who owns no crag', async () => {
    signInOwner({});
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument();
    expect(listAuditEntries).not.toHaveBeenCalled();
  });

  it('waits for the crag roles of a slow sign-in, then lists the entries', async () => {
    signInOwner(null);
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading your crag roles');
    expect(screen.queryByRole('heading', { name: 'Page Not Found' })).not.toBeInTheDocument();

    act(() => signInOwner({ roshka: 'owner' }));

    expect(await screen.findByRole('row', { name: /Olga Owner/ })).toBeInTheDocument();
  });

  it('lists the entries for a superadmin', async () => {
    signInTestUser();
    renderPage();

    const row = await screen.findByRole('row', { name: /Olga Owner/ });
    expect(within(row).getByText('Edited sector')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Sector 1' })).toBeInTheDocument();
    expect(within(row).getByText('name: A → B')).toBeInTheDocument();
    expect(await within(row).findByRole('button', { name: 'Roshka' })).toBeInTheDocument();
    expect(lastRequest()).toEqual({ filters: {}, cursor: null, limit: 50 });
  });

  it('pages by cursor and goes back to a loaded page without a new request', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockImplementation(async (_filters, cursor) => (
      cursor === 'c2' ? page([entry('2')]) : page([entry('1')], 'c2')
    ));
    renderPage();

    await screen.findByRole('button', { name: 'Sector 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    expect(await screen.findByRole('button', { name: 'Sector 2' })).toBeInTheDocument();
    expect(lastRequest().cursor).toBe('c2');
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Page 1' }));
    expect(await screen.findByRole('button', { name: 'Sector 1' })).toBeInTheDocument();
    expect(listAuditEntries).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Page 2' })).toBeInTheDocument();
  });

  it('goes back to the first page when a filter changes, and keeps the filter in the URL', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockImplementation(async (filters, cursor) => (
      cursor === 'c2' || filters.action ? page([entry('2')]) : page([entry('1')], 'c2')
    ));
    renderPage();
    await screen.findByRole('button', { name: 'Sector 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByRole('button', { name: 'Sector 2' });

    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'action:sector.delete' } });

    await waitFor(() => {
      expect(lastRequest()).toEqual({ filters: { action: 'sector.delete' }, cursor: null, limit: 50 });
    });
    expect(screen.getByTestId('search')).toHaveTextContent('?action=sector.delete');
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument();
  });

  it('nests the route operations under Edited sector, and one replaces the action filter', async () => {
    signInTestUser();
    renderPage('/admin/audit?action=crag.update');
    await screen.findByRole('button', { name: 'Sector 1' });

    const select = screen.getByLabelText('Action');
    const labels = within(select).getAllByRole('option').map((option) => option.textContent);
    const edited = labels.indexOf('Edited sector');
    expect(labels.slice(edited, edited + 4)).toEqual([
      'Edited sector',
      '    Route added',
      '    Route edited',
      '    Route deleted',
    ]);
    expect(select).toHaveValue('action:crag.update');

    fireEvent.change(select, { target: { value: 'sub:route.delete' } });

    await waitFor(() => {
      expect(lastRequest().filters).toEqual({ subAction: 'route.delete' });
    });
    expect(screen.getByTestId('search')).toHaveTextContent('?subAction=route.delete');
    expect(select).toHaveValue('sub:route.delete');
  });

  it('lists the routes of an entry under its action, and filters by one', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockResolvedValue(page([entry('1', {
      changes: [
        { op: 'removed', field: 'routes', key: 'r2', label: 'Arete', value: {} },
        { op: 'changed', field: 'routes', key: 'r1', label: 'Classic', fields: { grade: { before: '6a', after: '6b' } } },
      ],
      subChanges: [
        { action: 'route.delete', id: 'r2', label: 'Arete' },
        { action: 'route.update', id: 'r1', label: 'Classic' },
      ],
    })]));
    renderPage();

    const row = await screen.findByRole('row', { name: /Olga Owner/ });
    expect(within(row).getByText('Edited sector')).toBeInTheDocument();
    expect(within(row).getByText(/Route edited:/)).toBeInTheDocument();
    expect(within(row).getByText(/Route deleted:/)).toBeInTheDocument();
    expect(within(row).getByText('grade: 6a → 6b')).toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: 'Classic' }));

    expect(await screen.findByText('Route: Classic')).toBeInTheDocument();
    await waitFor(() => {
      expect(lastRequest().filters).toEqual({ routeId: 'r1' });
    });
    expect(screen.getByTestId('search')).toHaveTextContent('?routeId=r1');
  });

  it('names the route chip from the loaded entries after a reload', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockResolvedValue(page([entry('1', {
      subChanges: [{ action: 'route.create', id: 'r9', label: 'Roof' }],
    })]));
    renderPage('/admin/audit?routeId=r9');

    expect(await screen.findByText('Route: Roof')).toBeInTheDocument();
  });

  it('lists the routes a deleted sector took in its dialog', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockResolvedValue(page([entry('1', {
      action: 'sector.delete',
      changes: undefined,
      snapshot: { name: 'Sector 1', routes: [] },
      subChanges: [
        { action: 'route.delete', id: 'r1', label: 'Classic' },
        { action: 'route.delete', id: 'r2', label: 'Arete' },
      ],
    })]));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Details: Deleted sector/ }));

    const dialog = screen.getByRole('dialog', { name: 'Deleted sector' });
    const routes = within(dialog).getByRole('heading', { name: 'Routes' }).closest('section') as HTMLElement;
    expect(routes).toHaveTextContent('Route deleted: Classic, Arete');
  });

  it('reads the filters from the URL', async () => {
    signInTestUser();
    renderPage('/admin/audit?cragId=other&from=2026-12-01');

    await waitFor(() => {
      expect(lastRequest().filters).toEqual({ cragId: 'other', from: '2026-12-01' });
    });
    expect(screen.getByLabelText('Crag')).toHaveValue('other');
    expect(screen.getByLabelText('From')).toHaveValue('2026-12-01');
    // The panel starts closed, and its button counts the filters set in it.
    expect(screen.getByRole('button', { name: 'Filters (2)' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('resets every filter, and an email not applied yet, from the panel', async () => {
    signInTestUser();
    renderPage('/admin/audit?cragId=other&action=sector.delete');
    await waitFor(() => {
      expect(lastRequest().filters).toEqual({ cragId: 'other', action: 'sector.delete' });
    });
    fireEvent.change(screen.getByLabelText('Changed by email'), { target: { value: 'olga' } });

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    await waitFor(() => {
      expect(screen.getByTestId('search')).toBeEmptyDOMElement();
    });
    expect(screen.getByLabelText('Crag')).toHaveValue('');
    expect(screen.getByLabelText('Action')).toHaveValue('');
    expect(screen.getByLabelText('Changed by email')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  });

  it('filters by the actor a row names, shown as a removable chip', async () => {
    signInTestUser();
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Olga Owner' }));

    expect(await screen.findByText('Who: Olga Owner')).toBeInTheDocument();
    await waitFor(() => {
      expect(lastRequest().filters).toEqual({ uid: 'owner' });
    });

    expect(screen.getByTestId('search')).toHaveTextContent('?uid=owner');

    // The unfiltered page is still fresh in the cache, so it is shown with no new request.
    fireEvent.click(screen.getByRole('button', { name: 'Remove the who filter' }));
    await waitFor(() => {
      expect(screen.getByTestId('search')).toBeEmptyDOMElement();
    });
    expect(screen.queryByText('Who: Olga Owner')).not.toBeInTheDocument();
  });

  it('filters by email when Enter is pressed', async () => {
    signInTestUser();
    renderPage();
    await screen.findByRole('button', { name: 'Sector 1' });

    const email = screen.getByLabelText('Changed by email');
    fireEvent.change(email, { target: { value: ' Olga@Example.com ' } });
    expect(lastRequest().filters).toEqual({});
    fireEvent.submit(email.closest('form') as HTMLFormElement);

    await waitFor(() => {
      expect(lastRequest().filters).toEqual({ email: 'Olga@Example.com' });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(screen.getByTestId('search')).toBeEmptyDOMElement();
    });
    expect(screen.getByLabelText('Changed by email')).toHaveValue('');
  });

  it('shows the changes of an entry in a dialog', async () => {
    signInTestUser();
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Details: Edited sector, Sector 1/ }));

    const dialog = screen.getByRole('dialog', { name: 'Edited sector' });
    expect(within(dialog).getByText('name')).toBeInTheDocument();
    expect(within(dialog).getByText('A')).toBeInTheDocument();
    expect(within(dialog).getByText('B')).toBeInTheDocument();
    expect(within(dialog).getByText('owner@example.com')).toBeInTheDocument();
  });

  it('names a route change in the dialog by what happened to the route', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockResolvedValue(page([entry('1', {
      changes: [
        { op: 'changed', field: 'routes', key: 'r1', label: 'Classic', fields: { grade: { before: '6a', after: '6b' } } },
        { op: 'added', field: 'images', key: 'topo.webp', value: { imageFile: 'topo.webp' } },
      ],
      subChanges: [{ action: 'route.update', id: 'r1', label: 'Classic' }],
    })]));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Details: Edited sector/ }));

    const changes = within(screen.getByRole('dialog')).getAllByRole('listitem')
      .filter((item) => item.classList.contains('audit-entry__change'));
    expect(changes[0]).toHaveTextContent(/^Route edited: Classic/);
    expect(changes[1]).toHaveTextContent(/^images: added topo\.webp/);
    expect(within(screen.getByRole('dialog')).queryByRole('heading', { name: 'Routes' })).not.toBeInTheDocument();
  });

  it('offers an owner only the crags they manage', async () => {
    signInOwner({ roshka: 'owner' });
    renderPage();

    await screen.findByRole('button', { name: 'Sector 1' });
    await waitFor(() => {
      const options = within(screen.getByLabelText('Crag')).getAllByRole('option');
      expect(options.map((option) => option.textContent)).toEqual(['All crags', 'Roshka']);
    });
  });

  it('explains a failed request', async () => {
    signInTestUser();
    vi.mocked(listAuditEntries).mockRejectedValue(new Error('Not your crag'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Not your crag');
  });
});
