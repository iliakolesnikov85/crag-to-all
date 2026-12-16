import { useState, type ReactNode } from 'react';
import type { TopoRoute } from '@crag-to-all/shared-crag';
import { Link } from 'react-router';
import RouteRating from '../routes/RouteRating';
import { useCrag } from '../../context/CragContext';
import type { Route } from '../../types';
import { routePath } from '../../utils/routes/routePaths';
import RouteTags from './RouteTags';
import ZoomableTopo from './ZoomableTopo';
import './TopoBlock.scss';

/** One route in the list under a topo. */
interface TopoRouteItem {
  name: string;
  /** Index into the sector's routes. */
  sourceIndex: number;
  /** Position in this topo's route list, from 0. */
  index: number;
  /** Routes listed under this topo. */
  count: number;
}

interface TopoBlockProps {
  sectorName: string;
  src: string;
  /** Place of this topo in the sector, from 1. */
  number: number;
  /** Topos in the sector. */
  count: number;
  /** Routes drawn on this topo, in their order there. */
  routes: readonly TopoRoute<Route>[];
  /** Shown next to the topo's number, such as its options menu. */
  actions?: ReactNode;
  /** Shown next to each route in the list, such as its options menu. */
  routeActions?: (item: TopoRouteItem) => ReactNode;
}

interface TopoRouteRowProps {
  sectorName: string;
  route: Route;
  /** Place in the topo's route list, from 1. */
  number: number;
  highlighted: boolean;
  onClick: () => void;
  actions?: ReactNode;
}

function TopoRouteRow({ sectorName, route, number, highlighted, onClick, actions }: TopoRouteRowProps) {
  const { getUrl } = useCrag();
  return (
    <li className={`route-item${highlighted ? ' highlighted' : ''}`} onClick={onClick}>
      <div className="route-content">
        <div className="route-title-row">
          <div className="route-title-main">
            <span className="route-number">{number}. </span>
            <span className="route-name">
              <Link className="link" to={getUrl(routePath(sectorName, route.name))}>{route.name}</Link>
            </span>
            {route.grade ? (
              <>
                <span className="route-name">,</span>
                <span className="route-grade"> {route.grade}</span>
              </>
            ) : null}
            <RouteRating rating={route.rating} ratingVotes={route.ratingVotes} />
          </div>
          {actions}
        </div>
        {route.description && <div className="route-desc">{route.description}</div>}
        {typeof route.height === 'number' ? <div className="route-height">Height: {route.height} m</div> : null}
      </div>
      <RouteTags sectorName={sectorName} route={route} />
    </li>
  );
}

/** One topo of a sector page, with its numbered route list. A route clicked in either is highlighted in both. */
function TopoBlock({
  sectorName,
  src,
  number,
  count,
  routes,
  actions,
  routeActions,
}: TopoBlockProps) {
  /** Index into `routes`, or null when none is highlighted. */
  const [highlighted, setHighlighted] = useState<number | null>(null);
  const toggleHighlight = (index: number) => {
    setHighlighted((current) => (current === index ? null : index));
  };
  const lines = routes.map(({ line }, index) => ({ line, highlighted: index === highlighted }));

  return (
    <div className="topo-block">
      <ZoomableTopo src={src} number={number} count={count} lines={lines} onNumberClick={toggleHighlight} />
      <div className="topo-routes">
        <div className="topo-routes-header">
          <h4>{number}/{count}</h4>
          {actions}
        </div>
        {routes.length > 0 ? (
          <ul className="routes-list">
            {routes.map(({ route, sourceIndex }, index) => (
              <TopoRouteRow
                key={route.id}
                sectorName={sectorName}
                route={route}
                number={index + 1}
                highlighted={index === highlighted}
                onClick={() => toggleHighlight(index)}
                actions={routeActions?.({ name: route.name, sourceIndex, index, count: routes.length })}
              />
            ))}
          </ul>
        ) : (
          <div className="no-routes-message">
            No routes yet :)
          </div>
        )}
      </div>
    </div>
  );
}

export default TopoBlock;
