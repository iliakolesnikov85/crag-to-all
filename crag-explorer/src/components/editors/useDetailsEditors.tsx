import { useEffect, useRef, useState } from 'react';
import { EditConflictError } from '../../api/saveWithRebase';
import { usePatchSector, type SectorSaveInput } from '../../api/useCragMutations';
import { useCanEditCrag } from '../../auth/useAuthSession';
import RouteDetailsModal from './RouteDetailsModal';
import SectorDetailsModal from './SectorDetailsModal';
import { confirm } from '../../context/ConfirmContext';
import { useCrag } from '../../context/CragContext';
import type { Route, Sector } from '../../types';
import {
  EDIT_MISSING_ID_MESSAGE,
  EDIT_MISSING_VERSION_MESSAGE,
  PERMISSION_MESSAGE,
  hasEditIdentity,
  otherRouteNames,
  otherSectorNames,
  type EditableSector,
} from '../../utils/editors/editAccess';
import type { SectorDetailsPatch } from '../../utils/editors/sectorDetails';
import { setMapCenter } from '../../utils/map';

const MISSING_SECTOR_MESSAGE = 'This sector could not be found. Reload the page and try again.';

interface UseDetailsEditorsOptions {
  sectors: readonly Sector[];
  /**
   * Close editors for a different sector. `null` means this page has no current
   * sector. Leave unset on pages that are not tied to one sector.
   */
  boundSectorId?: string | null;
  onNotice?: (message: string | null) => void;
  onSectorSaved?: (sector: Sector) => void;
  onRouteSaved?: (saved: Sector, route: Route, mode: 'add' | 'edit') => void;
}

/**
 * An open route form. `base` is the sector when it opened: the save is made
 * from it, so a change someone else saves meanwhile merges in field by field.
 * An add form keeps one `routeId` for all its saves, so saving again after a
 * save whose response was lost merges with the route that save stored.
 */
type RouteEditState =
  | { mode: 'add'; base: EditableSector; routeId: string }
  | { mode: 'edit'; base: EditableSector; route: Route };

interface DeleteRouteInput {
  sector: Sector;
  routeId: string;
  /** Report a refusal or a failed save here. Defaults to the page notice. */
  onError?: (message: string | null) => void;
}

function replaceRoute(routes: readonly Route[], routeId: string, route: Route): Route[] | null {
  const index = routes.findIndex((item) => item.id === routeId);
  if (index < 0) return null;
  return routes.map((item, itemIndex) => (itemIndex === index ? route : item));
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function useDetailsEditors({
  sectors,
  boundSectorId,
  onNotice,
  onSectorSaved,
  onRouteSaved,
}: UseDetailsEditorsOptions) {
  const { crag, getUrl } = useCrag();
  const patchSector = usePatchSector(crag.id);
  // The sector when its form opened. The form's patch holds only what it changed on it.
  const [sectorEdit, setSectorEdit] = useState<EditableSector | null>(null);
  const [sectorError, setSectorError] = useState<string | null>(null);
  const [routeEdit, setRouteEdit] = useState<RouteEditState | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  // Set when a save reported a conflict: the next save of that form puts its values over the others.
  const [sectorOverwrite, setSectorOverwrite] = useState(false);
  const [routeOverwrite, setRouteOverwrite] = useState(false);
  const onNoticeRef = useRef(onNotice);
  const onSectorSavedRef = useRef(onSectorSaved);
  const onRouteSavedRef = useRef(onRouteSaved);
  onNoticeRef.current = onNotice;
  onSectorSavedRef.current = onSectorSaved;
  onRouteSavedRef.current = onRouteSaved;
  const saving = patchSector.isPending;
  const canEdit = useCanEditCrag(crag);

  const report = (message: string | null) => {
    onNoticeRef.current?.(message);
  };

  const requireEditable = (sector: Sector): EditableSector | null => {
    if (!canEdit) {
      report(PERMISSION_MESSAGE);
      return null;
    }
    if (!hasEditIdentity(sector)) {
      report(sector.id ? EDIT_MISSING_VERSION_MESSAGE : EDIT_MISSING_ID_MESSAGE);
      return null;
    }
    report(null);
    return sector;
  };

  const closeSector = () => {
    setSectorEdit(null);
    setSectorError(null);
    setSectorOverwrite(false);
  };

  const closeRoute = () => {
    setRouteEdit(null);
    setRouteError(null);
    setRouteOverwrite(false);
  };

  useEffect(() => {
    if (boundSectorId === undefined) return;
    if (sectorEdit && sectorEdit.id !== boundSectorId) {
      setSectorEdit(null);
      setSectorError(null);
      setSectorOverwrite(false);
    }
    if (routeEdit && routeEdit.base.id !== boundSectorId) {
      setRouteEdit(null);
      setRouteError(null);
      setRouteOverwrite(false);
    }
  }, [boundSectorId, routeEdit, sectorEdit]);

  /** Saves `patch`, made from `base`. A change saved by someone else meanwhile merges in. */
  const savePatch = (input: SectorSaveInput): Promise<Sector> => patchSector.mutateAsync(input);

  const openSector = (sector: Sector) => {
    const target = requireEditable(sector);
    if (!target) return;
    closeSector();
    setSectorEdit(target);
  };

  const openRoute = (sector: Sector, index: number) => {
    const target = requireEditable(sector);
    if (!target) return;
    const route = target.routes[index];
    if (!route) return;
    closeRoute();
    setRouteEdit({ mode: 'edit', base: target, route });
  };

  const openNewRoute = (sector: Sector) => {
    const target = requireEditable(sector);
    if (!target) return;
    closeRoute();
    setRouteEdit({ mode: 'add', base: target, routeId: crypto.randomUUID() });
  };

  /** Moves an open route form onto `saved`, a sector this person just saved elsewhere. */
  const noteSaved = (saved: Sector) => {
    if (!hasEditIdentity(saved)) return;
    setRouteEdit((current) => {
      if (!current || current.base.id !== saved.id) return current;
      if (current.mode === 'add') return { ...current, base: saved };
      const route = saved.routes.find((item) => item.id === current.route.id);
      return route ? { ...current, base: saved, route } : { ...current, base: saved };
    });
  };

  const focusSectorOnMap = (sector: Sector) => {
    if (!sector.geo) return;
    setMapCenter(crag.id, [sector.geo.lat, sector.geo.lon], 17);
  };

  const saveSector = async (patch: SectorDetailsPatch) => {
    if (!sectorEdit || saving) return;
    if (!canEdit) {
      setSectorError(PERMISSION_MESSAGE);
      return;
    }
    setSectorError(null);
    try {
      const saved = await savePatch({ base: sectorEdit, patch, overwrite: sectorOverwrite });
      closeSector();
      onSectorSavedRef.current?.(saved);
    } catch (error) {
      console.error('Failed to save sector:', error);
      if (error instanceof EditConflictError) setSectorOverwrite(true);
      setSectorError(errorText(error, 'Failed to save sector'));
    }
  };

  const deleteRoute = async ({ sector, routeId, onError }: DeleteRouteInput): Promise<Sector | null> => {
    if (saving) return null;
    const notify = onError ?? report;
    if (!canEdit) {
      notify(PERMISSION_MESSAGE);
      return null;
    }
    if (!hasEditIdentity(sector)) {
      notify(sector.id ? EDIT_MISSING_VERSION_MESSAGE : EDIT_MISSING_ID_MESSAGE);
      return null;
    }
    const route = sector.routes.find((item) => item.id === routeId);
    if (!route) return null;
    const confirmed = await confirm({
      title: 'Delete route',
      message: `Delete the "${route.name}" route?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return null;
    notify(null);
    try {
      return await savePatch({
        base: sector,
        patch: { routes: sector.routes.filter((item) => item.id !== routeId) },
      });
    } catch (error) {
      console.error('Failed to delete route:', error);
      notify(errorText(error, 'Failed to delete route'));
      return null;
    }
  };

  const saveRoute = async (written: Route) => {
    if (!routeEdit || saving) return;
    if (!canEdit) {
      setRouteError(PERMISSION_MESSAGE);
      return;
    }
    const { mode, base } = routeEdit;
    const route = routeEdit.mode === 'add' ? { ...written, id: routeEdit.routeId } : written;
    setRouteError(null);
    try {
      // The page no longer shows the sector, so it was most likely deleted.
      if (!sectors.some((item) => item.id === base.id)) throw new Error(MISSING_SECTOR_MESSAGE);
      const routes = routeEdit.mode === 'add'
        ? [...base.routes, route]
        : replaceRoute(base.routes, routeEdit.route.id, route);
      if (!routes) return;
      const saved = await savePatch({ base, patch: { routes }, overwrite: routeOverwrite });
      closeRoute();
      onRouteSavedRef.current?.(saved, route, mode);
    } catch (error) {
      console.error('Failed to save routes:', error);
      if (error instanceof EditConflictError) setRouteOverwrite(true);
      setRouteError(errorText(error, 'Failed to save routes'));
    }
  };

  const routeSector = sectors.find((item) => item.id === routeEdit?.base.id);

  const dialogs = (
    <>
      {sectorEdit ? (
        <SectorDetailsModal
          open
          sector={sectorEdit}
          takenNames={otherSectorNames(sectors, sectorEdit)}
          mapUrl={getUrl('/map')}
          saving={saving}
          error={sectorError}
          onClose={() => {
            if (saving) return;
            closeSector();
          }}
          onLocationClick={() => focusSectorOnMap(sectorEdit)}
          onSave={(patch) => void saveSector(patch)}
        />
      ) : null}
      <RouteDetailsModal
        key={routeEdit === null
          ? 'route-idle'
          : routeEdit.mode === 'add'
            ? 'route-add'
            : `route-${routeEdit.route.id}`}
        open={routeEdit !== null}
        route={routeEdit?.mode === 'edit' ? routeEdit.route : null}
        sectorName={routeSector?.name ?? (routeEdit?.mode === 'edit' ? routeEdit.route.sectorName : '')}
        takenNames={otherRouteNames(
          routeSector?.routes ?? [],
          routeEdit?.mode === 'edit' ? routeEdit.route.id : null,
        )}
        saving={saving}
        error={routeError}
        onClose={() => {
          if (saving) return;
          closeRoute();
        }}
        onSave={(route) => void saveRoute(route)}
      />
    </>
  );

  return {
    requireEditable,
    openSector,
    openRoute,
    openNewRoute,
    noteSaved,
    deleteRoute,
    savePatch,
    saving,
    editingRoute: routeEdit !== null,
    dialogs,
  };
}

export default useDetailsEditors;
