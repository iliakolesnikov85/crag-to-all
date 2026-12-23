import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { routesOnTopo } from '@crag-to-all/shared-crag';
import { useCanEditCrag } from '../../auth/useAuthSession';
import SendRouteButton from '../../components/ascents/SendRouteButton';
import RouteFeed from '../../components/routes/RouteFeed';
import RoutePageOptionsMenu from '../../components/routes/RoutePageOptionsMenu';
import RouteRating from '../../components/routes/RouteRating';
import RouteTags from '../../components/sectors/RouteTags';
import SectorProperties from '../../components/sectors/SectorProperties';
import ZoomableTopo from '../../components/sectors/ZoomableTopo';
import { useCrag } from '../../context/CragContext';
import { Route, Sector } from '../../types';
import { ascentCountLabel } from '../../utils/ascents/ascentCount';
import { routePath, sectorPath } from '../../utils/routes/routePaths';
import { getCragImageUrl } from '../../utils/storage/firebaseStorage';
import useDetailsEditors from '../../utils/editors/useDetailsEditors';
import './RoutePage.scss';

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
      navigate(getUrl(routePath(saved.name, savedRoute.name)), { replace: true });
    },
  });
  const canEdit = useCanEditCrag(crag);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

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
    navigate(getUrl(sectorPath(sector.name)));
  };

  if (!sector) return <div className="page">Sector not found.</div>;
  if (!route) return <div className="page">Route not found.</div>;

  const topos = sector.images.filter(({ imageFile }) =>
    route.images.some((image) => image.imageFile === imageFile),
  );

  return (
    <div className="page">
      <div className="route-page">
        <div className="page-header">
          <div className="page-header__title">
            <h2>{route.name}</h2>
            <SendRouteButton size="lg" route={route} />
          </div>
          {canEdit ? (
            <RoutePageOptionsMenu
              disabled={editors.saving}
              onEdit={openEdit}
              onDelete={() => void handleDelete()}
            />
          ) : null}
          {headerError ? <p className="page-header__alert" role="alert">{headerError}</p> : null}
        </div>
        <div className="sector-link">
          Sector: <Link className="link" to={getUrl(sectorPath(sector.name))}>{sector.name}</Link>
        </div>
        <SectorProperties sector={sector} />
        <div className="route-info">
          <div className="route-info-header">
            {route.grade && <div className="route-grade">Grade: {route.grade}</div>}
            <RouteRating rating={route.rating} ratingVotes={route.ratingVotes} />
            {route.ascentCount !== undefined ? (
              <div className="route-ascent-count">{ascentCountLabel(route.ascentCount)}</div>
            ) : null}
          </div>
          {route.description && <div className="route-desc">{route.description}</div>}
          {typeof route.height === 'number' ? <div className="route-height">Height: {route.height} m</div> : null}
          <RouteTags sectorName={sector.name} route={route} />
        </div>
        <div className="topos-list">
          {topos.map(({ imageFile }, index) => (
            <ZoomableTopo
              key={`${index}:${imageFile}`}
              src={getCragImageUrl(crag.id, imageFile)}
              number={index + 1}
              count={topos.length}
              lines={routesOnTopo(sector.routes, imageFile).map((item) => ({
                line: item.line,
                highlighted: item.route.id === route.id,
              }))}
            />
          ))}
        </div>
        <RouteFeed routeId={route.id} cragId={crag.id} />
      </div>
      {editors.dialogs}
    </div>
  );
};

export default RoutePage;
