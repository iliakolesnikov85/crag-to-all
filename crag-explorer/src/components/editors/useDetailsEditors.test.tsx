import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/apiError';
import { getCrag, patchSector } from '../../api/client';
import { setAuthAccount } from '../../auth/session';
import { signInTestUser } from '../../test/authAccount';
import { CragContext } from '../../context/CragContext';
import { withQueryClient } from '../../test/helpers';
import { SAMPLE_CRAG_ID, sampleCragData } from '../../test/fixtures/cragData';
import type { Route, Sector } from '../../types';
import useDetailsEditors from './useDetailsEditors';

vi.mock('../../api/client', () => ({
  getCrag: vi.fn(),
  patchSector: vi.fn(),
}));

const cragValue = {
  crag: { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', published: true },
  getUrl: (url: string) => url,
};

const editableSector: Sector = {
  ...sampleCragData.sectors[0],
  id: 'sector-1',
  version: 2,
};

const MISSING_SECTOR_MESSAGE = 'This sector could not be found. Reload the page and try again.';

function EditorsHarness({ initialSectors }: { initialSectors: Sector[] }) {
  const [sectors, setSectors] = useState(initialSectors);
  const editors = useDetailsEditors({ sectors });
  return (
    <>
      <button type="button" onClick={() => editors.openNewRoute(editableSector)}>Add route</button>
      <button type="button" onClick={() => editors.openRoute(editableSector, 0)}>Edit route</button>
      <button type="button" onClick={() => setSectors([])}>Drop sector</button>
      {editors.dialogs}
    </>
  );
}

function renderEditors() {
  return render(
    withQueryClient(
      <CragContext.Provider value={cragValue}>
        <EditorsHarness initialSectors={[editableSector]} />
      </CragContext.Provider>,
    ),
  );
}

describe('useDetailsEditors saveRoute', () => {
  beforeEach(() => {
    signInTestUser();
    vi.mocked(patchSector).mockReset();
  });

  it('opens the route editor after sign-in', () => {
    setAuthAccount(null);
    renderEditors();
    fireEvent.click(screen.getByRole('button', { name: 'Edit route' }));
    expect(screen.queryByRole('dialog', { name: 'Edit route' })).not.toBeInTheDocument();

    act(() => {
      signInTestUser();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit route' }));

    expect(screen.getByRole('dialog', { name: 'Edit route' })).toBeInTheDocument();
  });

  it('refuses to add a route when the sector is no longer loaded', () => {
    renderEditors();
    fireEvent.click(screen.getByRole('button', { name: 'Add route' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Arete' } });
    fireEvent.click(screen.getByRole('button', { name: 'Drop sector' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('dialog', { name: 'Add route' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(MISSING_SECTOR_MESSAGE);
    expect(patchSector).not.toHaveBeenCalled();
  });

  it('shows a change someone else made to the same route, then saves over it', async () => {
    const [classic, mystery] = editableSector.routes;
    const latest: Sector = {
      ...editableSector,
      version: 3,
      routes: [{ ...classic!, name: 'Classic Left' }, mystery!],
    };
    const versionConflict = () => new ApiError('Updated elsewhere.', 409, 'request-1', 'version_conflict');
    vi.mocked(getCrag).mockResolvedValue({ ...sampleCragData, version: 1, sectors: [latest] });
    vi.mocked(patchSector)
      .mockRejectedValueOnce(versionConflict())
      .mockRejectedValueOnce(versionConflict())
      .mockImplementationOnce(async (_cragId, _sectorId, _version, patch) => ({
        ...latest,
        version: 4,
        routes: patch.routes ?? latest.routes,
      }));
    renderEditors();
    fireEvent.click(screen.getByRole('button', { name: 'Edit route' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Classic Right' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Someone else changed the route "Classic" (name) while you were editing.',
    );
    expect(screen.getByLabelText('Name')).toHaveValue('Classic Right');
    expect(patchSector).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit route' })).not.toBeInTheDocument();
    });
    expect(patchSector).toHaveBeenLastCalledWith(SAMPLE_CRAG_ID, 'sector-1', 3, {
      routes: [{ ...classic!, name: 'Classic Right' }, mystery!],
    });
  });

  it('adds a route once when saved again after a save whose response was lost', async () => {
    let stored: Route | undefined;
    vi.mocked(patchSector)
      .mockImplementationOnce(async (_cragId, _sectorId, _version, patch) => {
        stored = patch.routes?.[patch.routes.length - 1];
        throw new TypeError('Failed to fetch');
      })
      .mockRejectedValueOnce(new ApiError('Updated elsewhere.', 409, 'request-1', 'version_conflict'))
      .mockImplementationOnce(async (_cragId, _sectorId, _version, patch) => ({
        ...editableSector,
        version: 4,
        routes: patch.routes ?? [],
      }));
    vi.mocked(getCrag).mockImplementation(async () => ({
      ...sampleCragData,
      version: 1,
      sectors: [{ ...editableSector, version: 3, routes: [...editableSector.routes, stored!] }],
    }));
    renderEditors();
    fireEvent.click(screen.getByRole('button', { name: 'Add route' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Roof' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Add route' })).not.toBeInTheDocument();
    });
    expect(stored).toMatchObject({ name: 'Roof' });
    expect(patchSector).toHaveBeenLastCalledWith(SAMPLE_CRAG_ID, 'sector-1', 3, {
      routes: [...editableSector.routes, stored],
    });
  });

  it('refuses to edit a route when the sector is no longer loaded', () => {
    renderEditors();
    fireEvent.click(screen.getByRole('button', { name: 'Edit route' }));
    fireEvent.click(screen.getByRole('button', { name: 'Drop sector' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('dialog', { name: 'Edit route' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(MISSING_SECTOR_MESSAGE);
    expect(patchSector).not.toHaveBeenCalled();
  });
});
