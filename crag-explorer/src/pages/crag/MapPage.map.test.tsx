import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { CragContext } from '../../context/CragContext';
import { FilterContext, useFilterState } from '../../context/FilterContext';
import { signInTestUser } from '../../test/authAccount';
import { SAMPLE_CRAG_ID, sampleCragData } from '../../test/fixtures/cragData';
import { withQueryClient } from '../../test/helpers';
import MapPage from './MapPage';

// MapPage.test.tsx replaces MapWidget with a stub. This file renders the real
// map, so it sees the buttons of the page and of the map toolbar together.

const editableCrag = {
  crag: { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', source: 'explorer' as const, published: true },
  getUrl: (url: string) => `/${url}`,
};

function FilterHarness({ children }: { children: ReactNode }) {
  const filter = useFilterState();
  return <FilterContext.Provider value={filter}>{children}</FilterContext.Provider>;
}

function renderMapPage() {
  return render(
    withQueryClient(
      <MemoryRouter initialEntries={['/map']}>
        <CragContext.Provider value={editableCrag}>
          <FilterHarness>
            <MapPage cragData={{ ...sampleCragData, source: 'explorer' }} />
          </FilterHarness>
        </CragContext.Provider>
      </MemoryRouter>,
    ),
  );
}

describe('MapPage with the real map', () => {
  beforeEach(() => {
    signInTestUser();
  });

  it('gives the page and toolbar add-sector buttons different names and one shared state', async () => {
    renderMapPage();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add sector on map' })).toBeInTheDocument();
    });
    const pageButton = screen.getByRole('button', { name: 'Add sector' });
    const toolbarButton = screen.getByRole('button', { name: 'Add sector on map' });

    fireEvent.click(pageButton);

    expect(pageButton).toHaveAttribute('aria-pressed', 'true');
    expect(toolbarButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Click the map where the new sector should be');

    fireEvent.click(toolbarButton);

    expect(pageButton).toHaveAttribute('aria-pressed', 'false');
    expect(toolbarButton).toHaveAttribute('aria-pressed', 'false');
  });
});
