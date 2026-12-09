import React, { useEffect, useState } from 'react';
import {
  MdArrowForward,
  MdCalendarMonth,
  MdDirectionsWalk,
  MdExplore,
  MdLocationOn,
  MdTerrain,
  MdVideocam,
  MdWbSunny,
  MdZoomOutMap,
} from 'react-icons/md';
import type { LinePoint } from '@crag-to-all/shared-crag';
import RouteOptionsMenu from '../routes/RouteOptionsMenu';
import RouteRating from '../routes/RouteRating';
import Button from '../ui/Button';
import TopoFigure from './TopoFigure';
import TopoOptionsMenu from './TopoOptionsMenu';
import TopoViewerModal from './TopoViewerModal';
import { Route, Sector } from '../../types';
import './SectorView.scss';

/** Scraped tag for routes with videos. The linked video chip stands in for it. */
const VIDEO_BETA_TAG = 'Video beta';

interface SectorViewProps {
  cragId: string;
  sector: Sector;
  route?: Route;
  imagesPaths?: string[];
  getImageUrl?: (cragId: string, imageFile: string) => string;
  printMode?: boolean;
  createLink?: (to: string, children: React.ReactNode, title?: string) => React.ReactNode;
  headerActions?: React.ReactNode;
  headerAlert?: string | null;
  /** Index into `sector.routes`. Present only when the viewer can edit routes. */
  onEditRoute?: (index: number) => void;
  /** Redraw the line for one route on the topo image it is listed under. */
  onRedrawRoute?: (imageFile: string, sourceIndex: number) => void;
  /** Drop one route from the topo image it is listed under. The route stays in the sector. */
  onRemoveRouteFromImage?: (imageFile: string, sourceIndex: number) => void;
  /** Visual index of a route on one topo image. Present only when the viewer can reorder routes. */
  onMoveRoute?: (imageFile: string, index: number, direction: -1 | 1) => void;
  routeMenuDisabled?: boolean;
  /** Open the route list to draw lines on this topo. Index into `sector.images`. */
  onDrawLines?: (index: number) => void;
  /** Index into `sector.images`. Present only when the viewer can edit topo images. */
  onDeleteTopo?: (index: number) => void;
  onMoveTopo?: (index: number, direction: -1 | 1) => void;
  topoMenuDisabled?: boolean;
}

const SectorView: React.FC<SectorViewProps> = ({
  cragId,
  sector,
  route,
  imagesPaths,
  getImageUrl,
  printMode,
  createLink,
  headerActions,
  headerAlert,
  onEditRoute,
  onRedrawRoute,
  onRemoveRouteFromImage,
  onMoveRoute,
  routeMenuDisabled = false,
  onDrawLines,
  onDeleteTopo,
  onMoveTopo,
  topoMenuDisabled = false,
}) => {

  const [highlighted, setHighlighted] = useState<number[]>([]);
  /** Index into the topos on screen, or null when the zoomed viewer is closed. */
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // Scroll to top when component mounts
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const onRouteClick = (imageIdx: number, routeIdx: number) => {
    setHighlighted(h => {
      const newH = Array.isArray(h) ? [...h] : [];
      newH[imageIdx] = h[imageIdx] === routeIdx ? -1 : routeIdx;
      return newH;
    })
  };

  if (!sector || !Array.isArray(sector.images)) return null;

  // Default link renderer that just returns text
  const defaultLink = (_to: string, children: React.ReactNode, _title?: string) => <span>{children}</span>;
  const renderLink = createLink || defaultLink;

  const renderVideoChip = (routeForLink: Route) => {
    const betaVideosPath = `/beta-videos/${encodeURIComponent(sector.name.toLowerCase())}/${encodeURIComponent(routeForLink.name.toLowerCase())}`;
    // Outside the link, so a click opens the videos without highlighting the route row.
    return (
      <span className="beta-video-link" onClick={(event) => event.stopPropagation()}>
        {renderLink(
          betaVideosPath,
          <span className="tag-chip tag-chip--video-beta">
            <MdVideocam className="beta-video-icon" aria-hidden="true" />
            {VIDEO_BETA_TAG}
            <span className="tag-chip__arrow" aria-hidden="true"><MdArrowForward /></span>
          </span>,
          'Watch beta videos',
        )}
      </span>
    );
  };

  const renderRouteTags = (routeForTags: Route) => {
    const showVideoChip = !printMode && (routeForTags.videos?.length ?? 0) > 0;
    const allTags = routeForTags.tags ?? [];
    const tags = showVideoChip ? allTags.filter((tag) => tag !== VIDEO_BETA_TAG) : allTags;
    if (!showVideoChip && tags.length === 0) return null;
    return (
      <div className="route-tags">
        {showVideoChip ? renderVideoChip(routeForTags) : null}
        {tags.map((tag, tagIndex) => (
          <span key={tagIndex} className="tag-chip">{tag}</span>
        ))}
      </div>
    );
  };

  const title = route?.name || sector.name;

  const renderRouteHeight = (height: number | undefined) => (
    typeof height === 'number' ? <div className="route-height">Height: {height} m</div> : null
  );

  const topos = sector.images
    .filter(image => !route || route.images.some(img => img.imageFile === image.imageFile))
    .map((image, imageIdx) => {
      // Find all routes that reference this image
      const routesForImage: (Route & { routeIndex?: number; line?: LinePoint[]; sourceIndex: number })[] = sector.routes
        .map((route, sourceIndex) => {
          const imgRef = route.images.find(img => img.imageFile === image.imageFile);
          return { ...route, routeIndex: imgRef?.routeIndex, line: imgRef?.line, sourceIndex };
        })
        .filter(x => x.routeIndex !== undefined)
        .sort((a, b) => (a!.routeIndex as number) - (b!.routeIndex as number));
      const lines = routesForImage.map((rt, rtIdx) => ({
        line: rt.line,
        highlighted: highlighted[imageIdx] === rtIdx || Boolean(route && route.name === rt.name),
      }));
      const src = imagesPaths ? imagesPaths[imageIdx] : (getImageUrl ? getImageUrl(cragId, image.imageFile) : '');
      return { image, routesForImage, lines, src };
    });
  const viewerTopo = viewerIndex === null || printMode ? undefined : topos[viewerIndex];

  return (
    <div className={`sector-view ${printMode ? 'print-mode' : ''} ${route ? 'route-view' : ''}`}>
      {headerActions || headerAlert ? (
        <div className="sector-view-header">
          <h2>{title}</h2>
          {headerActions}
          {headerAlert ? (
            <p className="sector-view-header__alert" role="alert">
              {headerAlert}
            </p>
          ) : null}
        </div>
      ) : (
        <h2>{title}</h2>
      )}
      {route ? <div className="sector-link-container">Sector: {renderLink(`/sector/${encodeURIComponent(sector.name.toLowerCase())}`, sector.name)}</div> : null}
      <div className="sector-info">
        <div className="sector-properties">
          {sector.geo && (
            <div className="sector-property" title="Coordinates">
              <span className="icon"><MdLocationOn aria-hidden="true" /></span>
              <span className="value">
                {printMode
                  ? `${sector.geo.lat}, ${sector.geo.lon}`
                  : renderLink('/map', `${sector.geo.lat}, ${sector.geo.lon}`)}
              </span>
            </div>
          )}
          {sector.season && (
            <div className="sector-property" title="Best season">
              <span className="icon"><MdCalendarMonth aria-hidden="true" /></span>
              <span className="value">{sector.season}</span>
            </div>
          )}
          {sector.approachTime && (
            <div className="sector-property" title="Approach time">
              <span className="icon"><MdDirectionsWalk aria-hidden="true" /></span>
              <span className="value">{sector.approachTime}</span>
            </div>
          )}
          {sector.altitude && (
            <div className="sector-property" title="Altitude">
              <span className="icon"><MdTerrain aria-hidden="true" /></span>
              <span className="value">{sector.altitude}</span>
            </div>
          )}
          {sector.orientation && (
            <div className="sector-property" title="Orientation">
              <span className="icon"><MdExplore aria-hidden="true" /></span>
              <span className="value">{sector.orientation}</span>
            </div>
          )}
          {sector.timeInSun && (
            <div className="sector-property" title="Time in sun">
              <span className="icon"><MdWbSunny aria-hidden="true" /></span>
              <span className="value">{sector.timeInSun}</span>
            </div>
          )}
        </div>
      </div>
      {route && (
        <div className="route-info">
          <div className="route-info-header">
            {route.grade && <div className="route-grade">Grade: {route.grade}</div>}
            <RouteRating rating={route.rating} ratingVotes={route.ratingVotes} />
          </div>
          {route.description && <div className="route-desc">{route.description}</div>}
          {renderRouteHeight(route.height)}
          {renderRouteTags(route)}
        </div>
      )}
      <div className="topos-list">
        {topos.map(({ image, routesForImage, lines, src }, imageIdx) => {
          return (
            <React.Fragment key={imageIdx}>
              <div className="topo-block">
                <div className="topo-image-container">
                  <TopoFigure
                    src={src}
                    alt={`Topo ${imageIdx + 1}`}
                    lines={lines}
                    showNumbers={!route}
                    onNumberClick={(routeIdx) => onRouteClick(imageIdx, routeIdx)}
                    onImageClick={printMode ? undefined : () => setViewerIndex(imageIdx)}
                  >
                    {printMode ? null : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        iconOnly
                        className="topo-zoom-button"
                        aria-label={`Zoom topo ${imageIdx + 1}`}
                        onClick={() => setViewerIndex(imageIdx)}
                      >
                        <MdZoomOutMap aria-hidden="true" />
                      </Button>
                    )}
                  </TopoFigure>
                </div>
                {!route && <div className="topo-routes">
                  <div className="topo-routes-header">
                    <h4>{imageIdx + 1}/{sector.images.length}</h4>
                    {onDrawLines && onDeleteTopo && onMoveTopo && !printMode ? (
                      <TopoOptionsMenu
                        index={imageIdx}
                        count={sector.images.length}
                        disabled={topoMenuDisabled}
                        onDrawLines={() => onDrawLines(imageIdx)}
                        onDelete={() => onDeleteTopo(imageIdx)}
                        onMoveUp={() => onMoveTopo(imageIdx, -1)}
                        onMoveDown={() => onMoveTopo(imageIdx, 1)}
                      />
                    ) : null}
                  </div>
                  {routesForImage.length > 0 ? (
                    <ul className="routes-list">
                        {routesForImage.map((route, routeIdx) => (
                          <li
                            key={routeIdx}
                            className={`route-item${highlighted[imageIdx] === routeIdx ? ' highlighted' : ''}`}
                            style={{ cursor: 'pointer' }}
                            onClick={() => onRouteClick(imageIdx, routeIdx)}
                          >
                            <div className="route-content">
                              <div className="route-title-row">
                                <div className="route-title-main">
                                  <span className="route-number">{routeIdx + 1}. </span>
                                  <span className="route-name">{renderLink(`/sector/${encodeURIComponent(sector.name.toLowerCase())}/${encodeURIComponent(route!.name.toLowerCase())}`, route!.name)}</span>
                                  {route!.grade ? <span className="route-name">,</span> : null}
                                  {route!.grade && <span className="route-grade"> {route!.grade}</span>}
                                  <RouteRating rating={route!.rating} ratingVotes={route!.ratingVotes} />
                                </div>
                                {onEditRoute && !printMode ? (
                                  <RouteOptionsMenu
                                    routeName={route!.name}
                                    index={routeIdx}
                                    count={routesForImage.length}
                                    disabled={routeMenuDisabled}
                                    onEditDetails={() => onEditRoute(route!.sourceIndex)}
                                    onRedraw={
                                      onRedrawRoute
                                        ? () => onRedrawRoute(image.imageFile, route!.sourceIndex)
                                        : undefined
                                    }
                                    onRemoveFromTopo={
                                      onRemoveRouteFromImage
                                        ? () => onRemoveRouteFromImage(image.imageFile, route!.sourceIndex)
                                        : undefined
                                    }
                                    onMoveUp={
                                      onMoveRoute
                                        ? () => onMoveRoute(image.imageFile, routeIdx, -1)
                                        : undefined
                                    }
                                    onMoveDown={
                                      onMoveRoute
                                        ? () => onMoveRoute(image.imageFile, routeIdx, 1)
                                        : undefined
                                    }
                                  />
                                ) : null}
                              </div>
                              {route!.description && <div className="route-desc">{route!.description}</div>}
                              {renderRouteHeight(route!.height)}
                            </div>
                            {renderRouteTags(route!)}
                          </li>
                        ))}
                      </ul>
                  ) : (
                    <div className="no-routes-message">
                      No routes yet :)
                    </div>
                  )}
                </div>}
              </div>
              {printMode && imageIdx !== sector.images.length - 1 && <div style={{ pageBreakAfter: 'always' }}></div>}
            </React.Fragment>
          );
        })}
      </div>
      {viewerTopo && viewerIndex !== null ? (
        <TopoViewerModal
          key={viewerTopo.image.imageFile}
          title={`Topo ${viewerIndex + 1} of ${topos.length}`}
          src={viewerTopo.src}
          alt={`Topo ${viewerIndex + 1}`}
          lines={viewerTopo.lines}
          showNumbers={!route}
          onNumberClick={(routeIdx) => onRouteClick(viewerIndex, routeIdx)}
          onClose={() => setViewerIndex(null)}
        />
      ) : null}
    </div>
  );
};

export default SectorView; 