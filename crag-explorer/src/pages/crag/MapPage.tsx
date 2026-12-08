import React from 'react';
import { useSearchParams } from 'react-router';
import './MapPage.scss';
import { CragData, Sector } from '../../types';
import { AddSectorButton, RoutesFilter, MapWidget } from '../../components';
import type { MapPlacementMode } from '../../components/map/MapToolbar';
import { useCanEditCrag } from '../../auth/useAuthSession';
import { useCrag } from '../../context/CragContext';
import { useFilter } from '../../context/FilterContext';
import { setBodyScrollLock } from '../../utils/browser/bodyScrollLock';
import { ADD_SECTOR_PARAM, wantsSectorPlacement } from '../../utils/map';

interface MapPageProps {
  cragData: CragData;
  onSectorGeoSaved?: (sector: Sector) => void;
  onSectorCreated?: (sector: Sector) => void;
}

const MapPage: React.FC<MapPageProps> = ({ cragData, onSectorGeoSaved, onSectorCreated }) => {
  const { crag } = useCrag();
  const canEdit = useCanEditCrag({ id: crag.id, source: cragData.source ?? crag.source });
  const [searchParams, setSearchParams] = useSearchParams();
  const { resetFilters } = useFilter();
  const [filteredSectors, setFilteredSectors] = React.useState<Sector[]>(cragData.sectors);
  const [placement, setPlacement] = React.useState<MapPlacementMode | null>(null);

  const handleSectorGeoSaved = React.useCallback((sector: Sector) => {
    setFilteredSectors((current) =>
      current.map((item) => (sector.id != null && item.id === sector.id ? sector : item)),
    );
    onSectorGeoSaved?.(sector);
  }, [onSectorGeoSaved]);

  // A new sector has no routes, so an active grade, text, or empty-sector filter
  // would drop its pin. Clear the filters before the parent adds it to the crag.
  const handleSectorCreated = React.useCallback((sector: Sector) => {
    resetFilters([...cragData.sectors, sector]);
    onSectorCreated?.(sector);
  }, [cragData.sectors, onSectorCreated, resetFilters]);

  const toggleAddSector = React.useCallback(() => {
    setPlacement((current) => (current === 'sector' ? null : 'sector'));
  }, []);

  // Add sector on the Routes tab opens this page with ?add=sector. Start placing,
  // then drop the parameter so Back or a reload does not start it again. Wait for
  // edit rights, since sign-in claims can arrive after the page opens.
  const sectorPlacementRequested = wantsSectorPlacement(searchParams);
  React.useEffect(() => {
    if (!sectorPlacementRequested || !canEdit) return;
    setPlacement('sector');
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete(ADD_SECTOR_PARAM);
      return next;
    }, { replace: true });
  }, [sectorPlacementRequested, canEdit, setSearchParams]);

  // Map fills the viewport; body scroll only causes rubber-banding / accidental pans.
  // Start at the top so the lock freezes the map, not whatever offset the previous page had.
  React.useEffect(() => {
    window.scrollTo(0, 0);
    setBodyScrollLock(true);
    return () => setBodyScrollLock(false);
  }, []);

  const mapCragData = React.useMemo(
    () => ({ ...cragData, sectors: filteredSectors }),
    [cragData, filteredSectors]
  );

  return (
    <div className="map-page page no-padding-mobile">

      {/* Route Filter Section */}
      <RoutesFilter
        sectors={cragData.sectors}
        onFilteredSectorsChange={setFilteredSectors}
        actions={canEdit ? (
          <AddSectorButton active={placement === 'sector'} onClick={toggleAddSector} />
        ) : null}
      />

      <MapWidget
        cragData={mapCragData}
        placement={placement}
        onPlacementChange={setPlacement}
        onSectorGeoSaved={handleSectorGeoSaved}
        onSectorCreated={handleSectorCreated}
      />
    </div>
  );
};

export default MapPage;
