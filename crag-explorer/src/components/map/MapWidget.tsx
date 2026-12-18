import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { uploadCragImage } from '../../api/client';
import { useCanEditCrag } from '../../auth/useAuthSession';
import { useCreateSector, usePatchCrag, usePatchSector } from '../../api/useCragMutations';
import { useCrag } from '../../context/CragContext';
import { useIsMobileLayout } from '../../utils/browser/useIsMobileLayout';
import { useLeafletMap } from '../../utils/map/useLeafletMap';
import { useLocationTracking } from '../../utils/map/useLocationTracking';
import { useMapFullscreen } from '../../utils/map/useMapFullscreen';
import { useMapMarkers, type MapMarkerEdit } from '../../utils/map/useMapMarkers';
import { useMarkerEditor } from '../../utils/map/useMarkerEditor';
import { useOnlineStatus } from '../../utils/browser/useOnlineStatus';
import { usePlacementMode } from '../../utils/map/usePlacementMode';
import { useSectorEditor } from '../../utils/map/useSectorEditor';
import { useSectorMarkers, type SectorMarkerEdit } from '../../utils/map/useSectorMarkers';
import { useStaticOverlays } from '../../utils/map/useStaticOverlays';
import { CragData, type CragMapMarker, type LatLng, Sector } from '../../types';
import { hasEditIdentity } from '../../utils/editors/editAccess';
import {
  DRAFT_MARKER_KEY,
  DRAFT_SECTOR_ID,
  DRAFT_SECTOR_LABEL,
  fitMapToCragBounds,
  markerKeyFromIndex,
  sectorMarkerKey,
} from '../../utils/map';
import MapAnchoredCard from './MapAnchoredCard';
import MapControlPortal from './MapControlPortal';
import MapToolbar, { type MapPlacementMode } from './MapToolbar';
import MarkerMapInfo from './MarkerMapInfo';
import SectorMapInfo from './SectorMapInfo';

const EMPTY_MARKERS: CragMapMarker[] = [];

interface MapWidgetProps {
  cragData: CragData;
  /** What the next map click adds. The page owns it, so its own Add sector button can start it. */
  placement: MapPlacementMode | null;
  onPlacementChange(placement: MapPlacementMode | null): void;
  onSectorGeoSaved?: (sector: Sector) => void;
  onSectorCreated?: (sector: Sector) => void;
}

type OpenCard =
  | { kind: 'sector'; id: string }
  | { kind: 'marker'; key: string };

interface LivePin {
  target: string;
  currentGeo: LatLng;
  dragging: boolean;
}

/** Where the open card sits. A drag keeps the resting point so the hidden card does not follow the pointer. */
function cardPlacement(
  live: LivePin | null,
  openKey: string | null,
  restingGeo: LatLng | null,
): { geo: LatLng | null; hidden: boolean } {
  if (live == null || live.target !== openKey) return { geo: restingGeo, hidden: false };
  if (live.dragging) return { geo: restingGeo, hidden: true };
  return { geo: live.currentGeo, hidden: false };
}

const MapWidget: React.FC<MapWidgetProps> = ({
  cragData,
  placement,
  onPlacementChange,
  onSectorGeoSaved,
  onSectorCreated,
}) => {
  const { crag } = useCrag();
  const online = useOnlineStatus();
  const isMobile = useIsMobileLayout();
  const patchSector = usePatchSector(crag.id);
  const createSectorMutation = useCreateSector(crag.id);
  const patchCrag = usePatchCrag(crag.id);
  const mapRef = useRef<HTMLDivElement>(null);
  const map = useLeafletMap(mapRef, { cragId: crag.id, cragData, online });
  const { fullscreen, toggleFullscreen } = useMapFullscreen(crag.id, map);
  const location = useLocationTracking(map);
  const [openCard, setOpenCard] = useState<OpenCard | null>(null);
  const selectedId = openCard?.kind === 'sector' ? openCard.id : null;
  const selectedMarkerKey = openCard?.kind === 'marker' ? openCard.key : null;
  const placing = placement != null;

  const canEdit = useCanEditCrag({
    id: crag.id,
    source: cragData.source ?? crag.source,
  });
  const markers = cragData.markers ?? EMPTY_MARKERS;

  const editor = useSectorEditor({
    map,
    sectors: cragData.sectors,
    saveSector: (sector, patch) => {
      if (!hasEditIdentity(sector)) {
        return Promise.reject(new Error('This sector cannot be saved because it has no id or version.'));
      }
      return patchSector.mutateAsync({ base: sector, patch });
    },
    createSector: async (input, topo) => {
      const images = topo ? [await uploadCragImage(crag.id, topo)] : undefined;
      return createSectorMutation.mutateAsync({ ...input, ...(images ? { images } : {}) });
    },
    onSaved: (sector) => onSectorGeoSaved?.(sector),
    onCreated: (sector) => {
      setOpenCard(sector.id != null ? { kind: 'sector', id: sector.id } : null);
      onSectorCreated?.(sector);
    },
  });
  const edit = editor.state;

  const markerEditor = useMarkerEditor({
    map,
    markers,
    version: cragData.version,
    saveMarkers: (next) => {
      if (typeof cragData.version !== 'number') {
        return Promise.reject(new Error('This crag cannot be saved because it has no version.'));
      }
      const base = { ...cragData, version: cragData.version };
      return patchCrag.mutateAsync({ base, patch: { markers: next } }).then((saved) => {
        if (!saved.markers) {
          throw new Error('Marker save returned an unexpected response');
        }
        return saved.markers;
      });
    },
    onSaved: (key) => setOpenCard({ kind: 'marker', key }),
    onDeleted: () => setOpenCard(null),
  });
  const markerEdit = markerEditor.state;

  // Draft pins omit the live position so typing or dragging does not rebuild the marker list.
  const draftSector = useMemo<Sector | null>(() => {
    if (edit?.target !== DRAFT_SECTOR_ID) return null;
    return { id: DRAFT_SECTOR_ID, name: DRAFT_SECTOR_LABEL, geo: edit.originalGeo, routes: [], images: [] };
  }, [edit?.target, edit?.originalGeo]);
  const markerSectors = useMemo(
    () => (draftSector ? [...cragData.sectors, draftSector] : cragData.sectors),
    [cragData.sectors, draftSector],
  );
  const draftMarker = useMemo<CragMapMarker | null>(() => {
    if (markerEdit?.target !== DRAFT_MARKER_KEY) return null;
    return { type: markerEdit.markerType, info: '', geo: markerEdit.originalGeo };
  }, [markerEdit?.target, markerEdit?.markerType, markerEdit?.originalGeo]);

  // Position is omitted while dragging: Leaflet owns the pin until the drop.
  const sectorPinGeo = edit != null && !edit.dragging ? edit.currentGeo : null;
  const sectorPinEdit = useMemo<SectorMarkerEdit | null>(() => {
    if (!edit) return null;
    return { key: edit.target, geo: edit.currentGeo, dragging: edit.dragging };
    // Not `edit`: it changes on every drag move, and the pin must not follow it then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.target, edit?.dragging, sectorPinGeo]);
  const markerPinGeo = markerEdit != null && !markerEdit.dragging ? markerEdit.currentGeo : null;
  const mapMarkerEdit = useMemo<MapMarkerEdit | null>(() => {
    if (!markerEdit) return null;
    return {
      key: markerEdit.target,
      geo: markerEdit.currentGeo,
      type: markerEdit.markerType,
      dragging: markerEdit.dragging,
    };
    // Not `markerEdit`: it changes on every drag move, and the pin must not follow it then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markerEdit?.target, markerEdit?.dragging, markerEdit?.markerType, markerPinGeo]);

  const selectSector = useCallback((id: string) => {
    setOpenCard({ kind: 'sector', id });
  }, []);
  const selectMarker = useCallback((key: string) => {
    setOpenCard({ kind: 'marker', key });
  }, []);

  useSectorMarkers(map, markerSectors, selectedId, sectorPinEdit, {
    onSelect: selectSector,
    onDragStart: editor.beginDrag,
    onDrag: editor.moveTo,
    onDragEnd: editor.endDrag,
  });
  useMapMarkers(map, markers, draftMarker, selectedMarkerKey, mapMarkerEdit, {
    onSelect: selectMarker,
    onDragStart: markerEditor.beginDrag,
    onDrag: markerEditor.moveTo,
    onDragEnd: markerEditor.endDrag,
  });
  useStaticOverlays(map, cragData.trails);
  usePlacementMode(map, placing, {
    onPlace(geo) {
      onPlacementChange(null);
      if (placement === 'marker') {
        markerEditor.startDraft(geo);
        setOpenCard({ kind: 'marker', key: DRAFT_MARKER_KEY });
        return;
      }
      editor.startDraft(geo);
      setOpenCard({ kind: 'sector', id: DRAFT_SECTOR_ID });
    },
    onCancel() {
      onPlacementChange(null);
    },
  });

  // Placing starts from the toolbar or from the page, so close the open card here.
  useEffect(() => {
    if (placing) setOpenCard(null);
  }, [placing]);

  // A click on the map background closes the card. While placing, that click drops the draft instead.
  useEffect(() => {
    if (!map || placing) return;
    const handleMapClick = () => setOpenCard(null);
    map.on('click', handleMapClick);
    return () => {
      map.off('click', handleMapClick);
    };
  }, [map, placing]);

  // The card hosts the edit. Closing it, or opening another pin, ends the edit.
  // A dismiss during a save is ignored until the save finishes, then retried,
  // so a failure cannot leave a pin editable with no card.
  const editTarget = edit?.target ?? null;
  const sectorSaving = edit?.saving ?? false;
  const editorRef = useRef(editor);
  editorRef.current = editor;
  useEffect(() => {
    if (editTarget != null && editTarget !== selectedId) editorRef.current.dismiss();
    if (selectedId === DRAFT_SECTOR_ID && editTarget !== DRAFT_SECTOR_ID) setOpenCard(null);
  }, [editTarget, selectedId, sectorSaving]);

  const markerEditTarget = markerEdit?.target ?? null;
  const markerSaving = markerEdit?.saving ?? false;
  const markerEditorRef = useRef(markerEditor);
  markerEditorRef.current = markerEditor;
  useEffect(() => {
    if (markerEditTarget != null && markerEditTarget !== selectedMarkerKey) markerEditorRef.current.dismiss();
    if (selectedMarkerKey === DRAFT_MARKER_KEY && markerEditTarget !== DRAFT_MARKER_KEY) setOpenCard(null);
  }, [markerEditTarget, selectedMarkerKey, markerSaving]);

  const togglePlacing = useCallback((mode: MapPlacementMode) => {
    onPlacementChange(placement === mode ? null : mode);
  }, [placement, onPlacementChange]);

  const selectedSector = useMemo(() => {
    if (selectedId == null) return null;
    if (selectedId === DRAFT_SECTOR_ID) return draftSector;
    return cragData.sectors.find((sector) => sectorMarkerKey(sector) === selectedId) ?? null;
  }, [selectedId, draftSector, cragData.sectors]);
  const selectedMarker = useMemo(() => {
    if (selectedMarkerKey == null) return null;
    if (selectedMarkerKey === DRAFT_MARKER_KEY) {
      if (!draftMarker) return null;
      return { key: DRAFT_MARKER_KEY, index: null, isNew: true, marker: draftMarker };
    }
    const index = markers.findIndex((_, itemIndex) => markerKeyFromIndex(itemIndex) === selectedMarkerKey);
    const marker = markers[index];
    if (index < 0 || !marker) return null;
    return { key: selectedMarkerKey, index, isNew: false, marker };
  }, [selectedMarkerKey, draftMarker, markers]);
  const selectedIsDraft = selectedSector?.id === DRAFT_SECTOR_ID;
  const markerCard = cardPlacement(markerEdit, selectedMarkerKey, selectedMarker?.marker.geo ?? null);
  const sectorCard = cardPlacement(edit, selectedId, selectedSector?.geo ?? null);
  const cardGeo = selectedMarker ? markerCard.geo : sectorCard.geo;
  const cardHidden = selectedMarker ? markerCard.hidden : sectorCard.hidden;
  // An edited pin has move arrows around it, so the desktop card sits higher.
  const cardEditing = selectedMarker
    ? markerEdit != null && markerEdit.target === selectedMarker.key
    : edit != null && edit.target === selectedId;
  const cardClassName = [
    selectedMarker ? 'sector-map-card--marker' : '',
    cardEditing ? 'sector-map-card--editing' : '',
  ].filter(Boolean).join(' ') || undefined;

  const card = selectedMarker ? (
    <MarkerMapInfo
      markerKey={selectedMarker.key}
      marker={selectedMarker.marker}
      index={selectedMarker.index}
      editor={markerEditor}
      editable={canEdit}
      isNew={selectedMarker.isNew}
    />
  ) : selectedSector && (
    <SectorMapInfo
      sector={selectedSector}
      editor={editor}
      editable={canEdit}
      isNew={selectedIsDraft}
    />
  );

  const closeCard = useCallback(() => setOpenCard(null), []);

  const placementSubject = placement === 'marker' ? 'marker' : 'sector';

  return (
    <div className={`map-widget${fullscreen ? ' map-widget--fullscreen' : ''}`}>
      <div ref={mapRef} className="map-container" />
      <MapControlPortal map={map} position="topleft" className="map-toolbar">
        <MapToolbar
          fullscreen={fullscreen}
          onToggleFullscreen={toggleFullscreen}
          locationStatus={location.status}
          onLocate={location.start}
          onResetBounds={() => {
            if (map) fitMapToCragBounds(map, cragData);
          }}
          canAdd={canEdit}
          placing={placement}
          onTogglePlacing={togglePlacing}
        />
      </MapControlPortal>
      {placing && (
        <div className="map-placement-hint" role="status">
          <span className="map-placement-hint__text">
            {isMobile
              ? `Tap the map where the new ${placementSubject} should be`
              : `Click the map where the new ${placementSubject} should be`}
          </span>
          <button
            type="button"
            className="map-placement-hint__cancel"
            onClick={() => onPlacementChange(null)}
          >
            Cancel
          </button>
        </div>
      )}
      {card && isMobile && (
        <div className={`sector-map-info-panel${cardHidden ? ' sector-map-info-panel--hidden' : ''}`}>
          {card}
        </div>
      )}
      {card && !isMobile && map && cardGeo && (
        <MapAnchoredCard
          map={map}
          geo={cardGeo}
          hidden={cardHidden}
          label={selectedMarker ? 'Map marker' : 'Sector details'}
          className={cardClassName}
          onClose={closeCard}
        >
          {card}
        </MapAnchoredCard>
      )}
    </div>
  );
};

export default MapWidget;
