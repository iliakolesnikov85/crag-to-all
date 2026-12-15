import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useCanEditCrag } from '../../auth/useAuthSession';
import RoutePageOptionsMenu from '../../components/routes/RoutePageOptionsMenu';
import SectorView from '../../components/sectors/SectorView';
import { useCrag } from '../../context/CragContext';
import { Route, Sector } from '../../types';
import { getCragImageUrl } from '../../utils/storage/firebaseStorage';
import { setMapCenter } from '../../utils/map';
import useDetailsEditors from '../../components/editors/useDetailsEditors';

interface RoutePageProps {
  sectors: Sector[];
}

function indexOfRoute(routes: readonly Route[], route: Route): number {
  const byId = routes.findIndex((item) => item.id === route.id);
  if (byId >= 0) return byId;
  return routes.findIndex((item) => item.name.toLowerCase() === route.name.toLowerCase());
}

const RoutePage: React.FC<RoutePageProps> = ({ sectors }) => {
  const { sectorName, routeName } = useParams<{ sectorName: string; routeName: string }>();
  const { crag, getUrl } = useCrag();
  const navigate = useNavigate();
  const [headerError, setHeaderError] = useState<string | null>(null);
  const requestedSector = (sectorName || '').toLowerCase();
  const requestedRoute = (routeName || '').toLowerCase();
  const sector = sectors.find((item) => item.name.toLowerCase() === requestedSector);
  const route = sector?.routes.find((item) => item.name.toLowerCase() === requestedRoute);
  const editors = useDetailsEditors({
    sectors,
    boundSectorId: sector?.id ?? null,
    onNotice: setHeaderError,
    onRouteSaved: (saved, savedRoute) => {
      if (savedRoute.name.toLowerCase() === requestedRoute) return;
      navigate(
        getUrl(
          `/sector/${encodeURIComponent(saved.name.toLowerCase())}/${encodeURIComponent(savedRoute.name.toLowerCase())}`,
        ),
        { replace: true },
      );
    },
  });
  const canEdit = useCanEditCrag(crag);

  const openEdit = () => {
    if (!sector || !route) return;
    const index = indexOfRoute(sector.routes, route);
    if (index < 0) return;
    editors.openRoute(sector, index);
  };

  const handleDelete = async () => {
    if (!sector || !route || editors.saving) return;
    const index = indexOfRoute(sector.routes, route);
    const routeId = sector.routes[index]?.id;
    if (!routeId) return;
    const saved = await editors.deleteRoute({ sector, routeId });
    if (!saved) return;
    navigate(getUrl(`/sector/${encodeURIComponent(sector.name.toLowerCase())}`));
  };

  if (!sector) return <div className="page">Sector not found.</div>;
  if (!route) return <div className="page">Route not found.</div>;

  return (
    <div className="page">
      <SectorView
        cragId={crag.id}
        sector={sector}
        route={route}
        getImageUrl={getCragImageUrl}
        headerActions={
          canEdit ? (
            <RoutePageOptionsMenu
              disabled={editors.saving}
              onEdit={openEdit}
              onDelete={() => void handleDelete()}
            />
          ) : undefined
        }
        headerAlert={headerError}
        createLink={(to: string, children: React.ReactNode, title?: string) => (
          <Link
            className="link"
            to={getUrl(to)}
            title={title}
            onClick={() => {
              if (to !== '/map') return;
              if (sector?.geo) setMapCenter(crag.id, [sector?.geo.lat, sector?.geo.lon], 17);
            }}
          >
            {children}
          </Link>
        )}
      />
      {editors.dialogs}
    </div>
  );
};

export default RoutePage;
