import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { CragContext, type CragContextType } from '../../context/CragContext';
import type { Sector } from '../../types';
import SectorProperties from './SectorProperties';

const { focusSectorOnMap } = vi.hoisted(() => ({ focusSectorOnMap: vi.fn() }));
vi.mock('../../utils/map', () => ({ focusSectorOnMap }));

const CRAG_ID = 'test-crag';

const cragValue: CragContextType = {
  crag: { id: CRAG_ID, cragName: 'Test Crag', published: true },
  getUrl: (url: string) => `/${CRAG_ID}${url}`,
};

function renderProperties(sector: Pick<Sector, 'geo' | 'season' | 'altitude'>) {
  return render(
    <MemoryRouter>
      <CragContext.Provider value={cragValue}>
        <SectorProperties sector={sector} />
      </CragContext.Provider>
    </MemoryRouter>,
  );
}

describe('SectorProperties', () => {
  it('centers the map on the sector when its coordinates are clicked', () => {
    renderProperties({ geo: { lat: 41.5, lon: 44.8 } });

    const link = screen.getByRole('link', { name: '41.5, 44.8' });
    expect(link).toHaveAttribute('href', '/test-crag/map');
    fireEvent.click(link);

    expect(focusSectorOnMap).toHaveBeenCalledWith(CRAG_ID, { lat: 41.5, lon: 44.8 });
  });

  it('shows only the details the sector has, each with its title', () => {
    renderProperties({ geo: null, season: 'Spring', altitude: '' });

    expect(screen.getByText('Spring').closest('.sector-property')).toHaveAttribute('title', 'Best season');
    expect(document.querySelectorAll('.sector-property')).toHaveLength(1);
  });
});
