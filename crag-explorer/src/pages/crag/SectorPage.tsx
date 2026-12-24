import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { routesOnTopo } from '@crag-to-all/shared-crag';
import { uploadCragImage } from '../../api/client';
import { useDeleteSector } from '../../api/useCragMutations';
import { useCanEditCrag } from '../../auth/useAuthSession';
import SendRouteButton from '../../components/ascents/SendRouteButton';
import AddTopoModal from '../../components/editors/AddTopoModal';
import DrawRouteModal from '../../components/editors/DrawRouteModal';
import RouteListModal from '../../components/editors/RouteListModal';
import RouteOptionsMenu from '../../components/routes/RouteOptionsMenu';
import SectorOptionsMenu from '../../components/sectors/SectorOptionsMenu';
import SectorProperties from '../../components/sectors/SectorProperties';
import TopoBlock from '../../components/sectors/TopoBlock';
import TopoOptionsMenu from '../../components/sectors/TopoOptionsMenu';
import { confirm } from '../../context/ConfirmContext';
import { useCrag } from '../../context/CragContext';
import { Image, Route, Sector, type LatLng, type LinePoint } from '../../types';
import {
  EDIT_MISSING_VERSION_MESSAGE,
  PERMISSION_MESSAGE,
  hasEditIdentity,
  type EditableSector,
} from '../../utils/editors/editAccess';
import { moveRouteOnImage, removeRouteFromImage, setRouteLineOnImage } from '../../utils/routes/routeOrder';
import { moveTopoImage, removeTopoImage } from '../../utils/media/topoImages';
import { sectorPath } from '../../utils/routes/routePaths';
import { getCragImageUrl } from '../../utils/storage/firebaseStorage';
import useDetailsEditors from '../../utils/editors/useDetailsEditors';
import './SectorPage.scss';

const DELETE_MISSING_ID_MESSAGE = 'This sector cannot be deleted because it has no id.';
const ROUTE_GONE_MESSAGE = 'Someone else deleted this route, so the line was not saved.';

interface SectorPageProps {
  sectors: Sector[];
}

type RouteDrawState = {
  index: number;
  route: Route;
  imageFile: string;
};

function indexOfDrawnRoute(routes: readonly Route[], draw: RouteDrawState): number {
  const current = routes[draw.index];
  if (current?.id === draw.route.id) return draw.index;
  return routes.findIndex((route) => route.id === draw.route.id);
}

const SectorPage: React.FC<SectorPageProps> = ({ sectors }) => {
  const { sectorName } = useParams<{ sectorName: string }>();
  const { crag, getUrl } = useCrag();
  const navigate = useNavigate();
  const deleteSectorMutation = useDeleteSector(crag.id);
  const [headerError, setHeaderError] = useState<string | null>(null);
  const [routesOpen, setRoutesOpen] = useState(false);
  const [drawImageFile, setDrawImageFile] = useState<string | null>(null);
  const [routesSectorId, setRoutesSectorId] = useState<string | null>(null);
  const [routeDraw, setRouteDraw] = useState<RouteDrawState | null>(null);
  const [routeListError, setRouteListError] = useState<string | null>(null);
  const [routeDrawError, setRouteDrawError] = useState<string | null>(null);
  const [addingTopo, setAddingTopo] = useState(false);
  const [addTopoSectorId, setAddTopoSectorId] = useState<string | null>(null);
  const [addTopoError, setAddTopoError] = useState<string | null>(null);
  const [topoSaving, setTopoSaving] = useState(false);
  const topoSavingRef = useRef(false);
  const requestedName = (sectorName || '').toLowerCase();
  const sector = sectors.find((item) => item.name.toLowerCase() === requestedName);
  const editors = useDetailsEditors({
    sectors,
    boundSectorId: sector?.id ?? null,
    onNotice: setHeaderError,
    onSectorSaved: (saved) => {
      if (saved.name.toLowerCase() !== requestedName) {
        navigate(getUrl(sectorPath(saved.name)), { replace: true });
      }
    },
    onRouteSaved: (saved, route, mode) => {
      if (mode !== 'add' || !drawImageFile) return;
      const index = saved.routes.findIndex((item) => item.id === route.id);
      const savedRoute = index >= 0 ? saved.routes[index] : undefined;
      if (!savedRoute) return;
      setRouteDrawError(null);
      setRouteDraw({ index, route: savedRoute, imageFile: drawImageFile });
    },
  });
  const canEdit = useCanEditCrag(crag);
  const saving = editors.saving;
  const menusDisabled = deleteSectorMutation.isPending || saving || topoSaving;

  const clearRouteSession = useCallback(() => {
    setRoutesOpen(false);
    setDrawImageFile(null);
    setRoutesSectorId(null);
    setRouteDraw(null);
    setRouteListError(null);
    setRouteDrawError(null);
  }, []);

  const requireEditable = (): EditableSector | null => {
    if (!sector) return null;
    return editors.requireEditable(sector);
  };

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!routesOpen && routeDraw === null) return;
    if (sector?.id != null && sector.id === routesSectorId) return;
    clearRouteSession();
  }, [clearRouteSession, routesOpen, routeDraw, routesSectorId, sector?.id]);

  useEffect(() => {
    if (!addingTopo) return;
    if (sector?.id != null && sector.id === addTopoSectorId) return;
    setAddingTopo(false);
    setAddTopoSectorId(null);
    setAddTopoError(null);
  }, [addingTopo, addTopoSectorId, sector?.id]);

  const handleDelete = async () => {
    if (!sector || deleteSectorMutation.isPending) return;
    if (!canEdit) {
      setHeaderError(PERMISSION_MESSAGE);
      return;
    }
    if (!sector.id) {
      setHeaderError(DELETE_MISSING_ID_MESSAGE);
      return;
    }
    const confirmed = await confirm({
      title: 'Delete sector',
      message: `Delete the "${sector.name}" sector? This permanently removes the sector and all of its routes.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;

    if (typeof sector.version !== 'number') {
      setHeaderError(EDIT_MISSING_VERSION_MESSAGE);
      return;
    }

    setHeaderError(null);
    try {
      await deleteSectorMutation.mutateAsync({ sectorId: sector.id, version: sector.version });
      navigate(getUrl('/routes'));
    } catch (error) {
      console.error('Failed to delete sector:', error);
      setHeaderError(error instanceof Error ? error.message : 'Failed to delete sector');
    }
  };

  const openEdit = () => {
    if (!sector) return;
    editors.openSector(sector);
  };

  const openAddTopo = () => {
    const target = requireEditable();
    if (!target) return;
    setHeaderError(null);
    setAddTopoError(null);
    setAddTopoSectorId(target.id);
    setAddingTopo(true);
  };

  /** Ties the route list and line drawing to this sector. Each save starts from the sector on screen. */
  const startRouteSession = (): boolean => {
    const target = requireEditable();
    if (!target) return false;
    setRoutesSectorId(target.id);
    return true;
  };

  const openRoutes = () => {
    if (!startRouteSession()) return;
    setDrawImageFile(null);
    setRouteListError(null);
    setRoutesOpen(true);
  };

  const openDrawLines = (imageIndex: number) => {
    const imageFile = sector?.images[imageIndex]?.imageFile;
    if (!imageFile || !startRouteSession()) return;
    setDrawImageFile(imageFile);
    setRouteListError(null);
    setRouteDrawError(null);
    setRouteDraw(null);
    setRoutesOpen(true);
  };

  const openRouteDetails = (index: number) => {
    if (!sector) return;
    editors.openRoute(sector, index);
  };

  const openListedRoute = (index: number) => {
    if (!sector) return;
    editors.openRoute(sector, index);
  };

  const openNewRoute = () => {
    if (!sector) return;
    editors.openNewRoute(sector);
  };

  const openRedraw = (imageFile: string, index: number) => {
    const route = sector?.routes[index];
    if (!route || !startRouteSession()) return;
    setRouteDrawError(null);
    setRouteDraw({ index, route, imageFile });
  };

  const closeRoutes = () => {
    if (saving) return;
    clearRouteSession();
  };

  /** Saves `routes`, made from `base`, the sector on screen. */
  const saveRoutes = async (
    base: Sector,
    routes: Route[],
    target: 'list' | 'line',
  ): Promise<Sector | null> => {
    if (!hasEditIdentity(base) || saving) return null;
    const setRouteError = target === 'list' ? setRouteListError : setRouteDrawError;
    if (!canEdit) {
      setRouteError(PERMISSION_MESSAGE);
      return null;
    }
    setRouteError(null);
    try {
      const saved = await editors.savePatch({ base, patch: { routes } });
      if (target === 'line') setRouteDraw(null);
      return saved;
    } catch (error) {
      console.error('Failed to save routes:', error);
      const message = error instanceof Error ? error.message : 'Failed to save routes';
      setRouteError(message);
      return null;
    }
  };

  const handleDeleteRoute = async (index: number) => {
    const routeId = sector?.routes[index]?.id;
    if (!sector || !routeId || saving) return;
    await editors.deleteRoute({ sector, routeId, onError: setRouteListError });
  };

  const handleRemoveFromImage = async (index: number) => {
    if (!sector || !drawImageFile || saving) return;
    const route = sector.routes[index];
    if (!route) return;
    const confirmed = await confirm({
      title: 'Remove route',
      message: `Remove the "${route.name}" route from this topo image?`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    const routes = removeRouteFromImage(sector.routes, index, drawImageFile);
    if (!routes) return;
    await saveRoutes(sector, routes, 'list');
  };

  const openDrawFromList = (index: number) => {
    if (!drawImageFile) return;
    const route = sector?.routes[index];
    if (!route) return;
    setRouteDrawError(null);
    setRouteDraw({ index, route, imageFile: drawImageFile });
  };

  const handleSaveRouteLine = async (line: LinePoint[]) => {
    if (!sector || !routeDraw) return;
    // The route comes from the sector, so it is missing only when someone deleted it.
    const index = indexOfDrawnRoute(sector.routes, routeDraw);
    if (index < 0) {
      setRouteDrawError(ROUTE_GONE_MESSAGE);
      return;
    }
    const next = setRouteLineOnImage(sector.routes, index, routeDraw.imageFile, line);
    if (!next) return;
    await saveRoutes(sector, next, 'line');
  };

  const requireTopoEditable = (): EditableSector | null => {
    if (saving) return null;
    return requireEditable();
  };

  const handleAddTopo = async (file: File, geo: LatLng | null) => {
    const target = requireEditable();
    if (!target || topoSavingRef.current || saving) return;
    topoSavingRef.current = true;
    setTopoSaving(true);
    setAddTopoError(null);
    try {
      const uploaded = await uploadCragImage(crag.id, file);
      const images = [...target.images, { imageFile: uploaded.imageFile }];
      const moveToPhoto = target.images.length === 0 && geo != null;
      const saved = await editors.savePatch({
        base: target,
        patch: moveToPhoto ? { images, geo } : { images },
      });
      editors.noteSaved(saved);
      setAddingTopo(false);
      setAddTopoSectorId(null);
    } catch (error) {
      console.error('Failed to add topo image:', error);
      setAddTopoError(error instanceof Error ? error.message : 'Failed to add topo image');
    } finally {
      topoSavingRef.current = false;
      setTopoSaving(false);
    }
  };

  const saveTopoImages = async (target: EditableSector, images: Image[]) => {
    if (saving) return;
    setHeaderError(null);
    try {
      const saved = await editors.savePatch({
        base: target,
        patch: { images },
      });
      editors.noteSaved(saved);
    } catch (error) {
      console.error('Failed to update topo images:', error);
      setHeaderError(error instanceof Error ? error.message : 'Failed to update topo images');
    }
  };

  const handleDeleteTopo = async (index: number) => {
    const target = requireTopoEditable();
    if (!target?.images[index]) return;
    const confirmed = await confirm({
      title: 'Delete topo image',
      message: `Delete topo image ${index + 1}/${target.images.length}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    const next = removeTopoImage(target.images, index);
    if (!next) return;
    await saveTopoImages(target, next);
  };

  const handleMoveTopo = async (index: number, direction: -1 | 1) => {
    const target = requireTopoEditable();
    if (!target) return;
    const next = moveTopoImage(target.images, index, direction);
    if (!next) return;
    const place = direction < 0 ? 'up' : 'down';
    const confirmed = await confirm({
      title: 'Move topo image',
      message: `Move topo image ${index + 1}/${target.images.length} ${place}?`,
      confirmLabel: 'Move',
    });
    if (!confirmed) return;
    await saveTopoImages(target, next);
  };

  const handleRemoveRouteFromImage = async (imageFile: string, sourceIndex: number) => {
    const target = requireTopoEditable();
    if (!target) return;
    const route = target.routes[sourceIndex];
    if (!route) return;
    const confirmed = await confirm({
      title: 'Remove route',
      message: `Remove the "${route.name}" route from this topo image?`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    const next = removeRouteFromImage(target.routes, sourceIndex, imageFile);
    if (!next) return;
    setHeaderError(null);
    try {
      const saved = await editors.savePatch({
        base: target,
        patch: { routes: next },
      });
      editors.noteSaved(saved);
    } catch (error) {
      console.error('Failed to remove route from topo image:', error);
      setHeaderError(error instanceof Error ? error.message : 'Failed to remove route from topo image');
    }
  };

  const handleMoveRoute = async (imageFile: string, index: number, direction: -1 | 1) => {
    const target = requireTopoEditable();
    if (!target) return;
    const next = moveRouteOnImage(target.routes, imageFile, index, direction);
    if (!next) return;
    const count = target.routes.filter((route) =>
      route.images.some((image) => image.imageFile === imageFile),
    ).length;
    const place = direction < 0 ? 'up' : 'down';
    const confirmed = await confirm({
      title: 'Move route',
      message: `Move route ${index + 1}/${count} ${place}?`,
      confirmLabel: 'Move',
    });
    if (!confirmed) return;
    setHeaderError(null);
    try {
      const saved = await editors.savePatch({
        base: target,
        patch: { routes: next },
      });
      editors.noteSaved(saved);
    } catch (error) {
      console.error('Failed to move route:', error);
      setHeaderError(error instanceof Error ? error.message : 'Failed to move route');
    }
  };

  if (!sector) return <div className="page">Sector not found.</div>;

  return (
    <div className="page">
      <div className="sector-page">
        <div className="page-header">
          <h2>{sector.name}</h2>
          {canEdit ? (
            <SectorOptionsMenu
              disabled={menusDisabled}
              canDelete={sector.images.length === 0}
              onEdit={openEdit}
              onAddTopo={openAddTopo}
              onRoutes={openRoutes}
              onDelete={() => void handleDelete()}
            />
          ) : null}
          {headerError ? <p className="page-header__alert" role="alert">{headerError}</p> : null}
        </div>
        <SectorProperties sector={sector} />
        <div className="topos-list">
          {sector.images.map(({ imageFile }, index) => (
            <TopoBlock
              // A sector can list the same topo file twice, so the file alone is not a unique key.
              key={`${index}:${imageFile}`}
              sectorName={sector.name}
              src={getCragImageUrl(crag.id, imageFile)}
              number={index + 1}
              count={sector.images.length}
              routes={routesOnTopo(sector.routes, imageFile)}
              actions={
                canEdit ? (
                  <TopoOptionsMenu
                    index={index}
                    count={sector.images.length}
                    disabled={menusDisabled}
                    onDrawLines={() => openDrawLines(index)}
                    onDelete={() => void handleDeleteTopo(index)}
                    onMoveUp={() => void handleMoveTopo(index, -1)}
                    onMoveDown={() => void handleMoveTopo(index, 1)}
                  />
                ) : undefined
              }
              routeActions={({ name, sourceIndex, index: routeIndex, count }) => {
                const route = sector.routes[sourceIndex];
                return (
                  <>
                    {route ? <SendRouteButton size="sm" route={route} /> : null}
                    {canEdit ? (
                      <RouteOptionsMenu
                        routeName={name}
                        index={routeIndex}
                        count={count}
                        disabled={menusDisabled}
                        onEditDetails={() => openRouteDetails(sourceIndex)}
                        onRedraw={() => openRedraw(imageFile, sourceIndex)}
                        onRemoveFromTopo={() => void handleRemoveRouteFromImage(imageFile, sourceIndex)}
                        onMoveUp={() => void handleMoveRoute(imageFile, routeIndex, -1)}
                        onMoveDown={() => void handleMoveRoute(imageFile, routeIndex, 1)}
                      />
                    ) : null}
                  </>
                );
              }}
            />
          ))}
        </div>
      </div>
      <AddTopoModal
        key={addTopoSectorId ?? 'add-topo'}
        open={addingTopo}
        offerPhotoLocation={sector.images.length === 0}
        currentGeo={sector.geo}
        saving={topoSaving || saving}
        error={addTopoError}
        onClose={() => {
          if (topoSaving || saving) return;
          setAddingTopo(false);
          setAddTopoSectorId(null);
          setAddTopoError(null);
        }}
        onSave={(file, geo) => void handleAddTopo(file, geo)}
      />
      {editors.dialogs}
      <RouteListModal
        open={routesOpen && !editors.editingRoute && routeDraw === null}
        mode={drawImageFile ? 'draw' : 'routes'}
        imageFile={drawImageFile ?? undefined}
        routes={sector.routes}
        saving={saving}
        error={routeListError}
        onClose={closeRoutes}
        onAdd={openNewRoute}
        onEdit={openListedRoute}
        onDelete={(index) => void handleDeleteRoute(index)}
        onDraw={openDrawFromList}
        onRemove={(index) => void handleRemoveFromImage(index)}
      />
      {routeDraw ? (
        <DrawRouteModal
          key={`${routeDraw.index}-${routeDraw.imageFile}`}
          open
          route={routeDraw.route}
          sectorRoutes={sector.routes}
          imageFile={routeDraw.imageFile}
          imageUrl={getCragImageUrl(crag.id, routeDraw.imageFile)}
          saving={saving}
          error={routeDrawError}
          onClose={() => {
            if (saving) return;
            if (routesOpen) {
              setRouteDraw(null);
              setRouteDrawError(null);
              return;
            }
            clearRouteSession();
          }}
          onSave={(line) => void handleSaveRouteLine(line)}
        />
      ) : null}
    </div>
  );
};

export default SectorPage;
