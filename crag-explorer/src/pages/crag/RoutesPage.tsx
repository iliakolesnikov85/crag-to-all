import React from 'react';
import { MdArrowDownward, MdArrowUpward, MdVideocam } from 'react-icons/md';
import { Link, useNavigate } from 'react-router';
import { useAuthSession, useCanEditCrag } from '../../auth/useAuthSession';
import { AddSectorButton, Pager, RoutesFilter } from '../../components';
import SendRouteButton from '../../components/ascents/SendRouteButton';
import RouteRating from '../../components/routes/RouteRating';
import TopoThumb from '../../components/routes/TopoThumb';
import { useCrag } from '../../context/CragContext';
import { useFilter } from '../../context/FilterContext';
import { Sector, Route } from '../../types';
import { hasAscentCounts } from '../../utils/ascents/ascentCount';
import { useIsMobileLayout } from '../../utils/browser/useIsMobileLayout';
import {
  ROUTE_SORT_LABELS,
  sortRouteRows,
  type RouteListRow,
  type SortField,
} from '../../utils/routes/routesSort';
import { mapAddSectorPath } from '../../utils/map';
import RoutesPageListOptionsMenu from '../../components/routes/RoutesPageListOptionsMenu';
import useDetailsEditors from '../../utils/editors/useDetailsEditors';
import './RoutesPage.scss';

const MISSING_SECTOR_MESSAGE = 'This sector could not be found.';
const MISSING_ROUTE_MESSAGE = 'This route could not be found.';
const SORT_FIELDS = Object.keys(ROUTE_SORT_LABELS) as SortField[];

interface RoutesPageProps {
  sectors: Sector[];
}

function sectorNamed(sectors: readonly Sector[], name: string): Sector | undefined {
  const key = name.toLowerCase();
  return sectors.find((sector) => sector.name.toLowerCase() === key);
}

const RoutesPage: React.FC<RoutesPageProps> = ({ sectors }) => {
  const { crag, getUrl } = useCrag();
  const canEdit = useCanEditCrag(crag);
  const signedIn = useAuthSession() !== null;
  // Offline, the checkmarks hide but their cells stay, so an ascent modal opened from one stays open.
  const showActions = canEdit || signedIn;
  // A pack saved before counts existed gets no empty column.
  const showAscents = hasAscentCounts(sectors);
  // Not rendered at all on a phone, whose cards have no room for them, so it downloads none.
  const showThumbs = !useIsMobileLayout();
  const navigate = useNavigate();
  const [actionError, setActionError] = React.useState<string | null>(null);
  const editors = useDetailsEditors({
    sectors,
    onNotice: setActionError,
  });
  const { sortField, setSortField, sortDirection, setSortDirection } = useFilter();
  const [filteredRoutes, setFilteredRoutes] = React.useState<Route[]>(
    () => sectors.flatMap((sector) => sector.routes)
  );
  const [filteredSectors, setFilteredSectors] = React.useState<Sector[]>(sectors);

  // Sorting logic (client-side)
  const [sortedRoutes, setSortedRoutes] = React.useState<RouteListRow[]>([]);
  const [pagedRoutes, setPagedRoutes] = React.useState<RouteListRow[]>([]);

  React.useEffect(() => {
    setSortedRoutes(
      sortRouteRows(filteredRoutes, filteredSectors, sortField, sortDirection),
    );
  }, [filteredRoutes, filteredSectors, sortField, sortDirection]);

  const handleSort = (field: SortField) => {
    const newDirection = field === sortField && sortDirection === 'asc' ? 'desc' : 'asc';
    setSortField(field);
    setSortDirection(newDirection);
  };

  // The fields of the visible columns, for the sort that Filters offers on narrow screens.
  const sortOptions = SORT_FIELDS
    .filter((field) => showAscents || field !== 'ascentCount')
    .map((field) => ({ value: field, label: ROUTE_SORT_LABELS[field] }));

  const getSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDirection === 'asc'
      ? <MdArrowUpward className="sort-icon" aria-hidden="true" />
      : <MdArrowDownward className="sort-icon" aria-hidden="true" />;
  };

  const openSectorDetails = (row: RouteListRow) => {
    const sector = sectorNamed(sectors, row.sectorName);
    if (!sector) {
      setActionError(MISSING_SECTOR_MESSAGE);
      return;
    }
    editors.openSector(sector);
  };

  const openRouteDetails = (row: RouteListRow) => {
    const sector = sectorNamed(sectors, row.sectorName);
    if (!sector) {
      setActionError(MISSING_SECTOR_MESSAGE);
      return;
    }
    const index = sector.routes.findIndex((item) => item.id === row.id);
    if (index < 0) {
      setActionError(MISSING_ROUTE_MESSAGE);
      return;
    }
    editors.openRoute(sector, index);
  };

  return (
    <div className="routes-page page">
      {/* Route Filter Section */}
      <RoutesFilter
        sectors={sectors}
        onFilteredRoutesChange={setFilteredRoutes}
        onFilteredSectorsChange={setFilteredSectors}
        actions={canEdit ? (
          <AddSectorButton onClick={() => navigate(mapAddSectorPath(getUrl))} />
        ) : null}
        sort={{ options: sortOptions, field: sortField, direction: sortDirection, onSort: handleSort }}
      />

      {actionError ? (
        <p className="routes-page__alert" role="alert">{actionError}</p>
      ) : null}

      <div className="routes-grid-container">
        <table className="routes-grid">
          <thead>
            <tr>
              <th
                className="sortable-header"
                onClick={() => handleSort('name')}
              >
                {ROUTE_SORT_LABELS.name} {getSortIcon('name')}
              </th>
              <th
                className="sortable-header"
                onClick={() => handleSort('grade')}
              >
                {ROUTE_SORT_LABELS.grade} {getSortIcon('grade')}
              </th>
              <th
                className="sortable-header rating-header"
                onClick={() => handleSort('rating')}
              >
                {ROUTE_SORT_LABELS.rating} {getSortIcon('rating')}
              </th>
              {showAscents ? (
                <th
                  className="sortable-header ascents-header"
                  onClick={() => handleSort('ascentCount')}
                >
                  {ROUTE_SORT_LABELS.ascentCount} {getSortIcon('ascentCount')}
                </th>
              ) : null}
              <th
                className="sortable-header"
                onClick={() => handleSort('sectorName')}
              >
                {ROUTE_SORT_LABELS.sectorName} {getSortIcon('sectorName')}
              </th>
              {showActions ? <th className="options-header" aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {pagedRoutes.map((route) => {
              const isEmptySectorRow = Boolean(route.isEmptySector);
              return (
                <tr
                  key={
                    isEmptySectorRow
                      ? `empty:${route.sectorName}`
                      : `${route.sectorName}/${route.name}`
                  }
                >
                  <td className="name-cell">
                    <div className="route-name-cell">
                      {showThumbs ? (
                        <TopoThumb
                          cragId={crag.id}
                          imageFile={isEmptySectorRow ? route.sectorTopoFile : route.images[0]?.imageFile}
                        />
                      ) : null}
                      <div className="route-name-row">
                        <Link
                          className={isEmptySectorRow ? 'link empty-sector-label' : 'link'}
                          to={
                            isEmptySectorRow
                              ? getUrl(`sector/${encodeURIComponent(route.sectorName.toLowerCase())}`)
                              : getUrl(`sector/${encodeURIComponent(route.sectorName.toLowerCase())}/${encodeURIComponent(route.name.toLowerCase())}`)
                          }
                        >
                          {isEmptySectorRow ? `(no routes)` : route.name}
                        </Link>
                        {(route.videos?.length ?? 0) > 0 && (
                          <Link
                            className="link"
                            to={getUrl(`beta-videos/${encodeURIComponent(route.sectorName.toLowerCase())}/${encodeURIComponent(route.name.toLowerCase())}`)}
                            title="Watch beta videos"
                          >
                            <MdVideocam className="beta-video-icon" aria-hidden="true" />
                          </Link>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="grade-cell">
                    {isEmptySectorRow ? '-' : route.grade || '?'}
                  </td>
                  <td className="rating-cell">
                    <RouteRating rating={route.rating} ratingVotes={route.ratingVotes} />
                  </td>
                  {showAscents ? (
                    <td className="ascents-cell">
                      {isEmptySectorRow ? null : route.ascentCount ?? '-'}
                    </td>
                  ) : null}
                  <td className="sector-cell">
                    <Link className="link" to={getUrl(`sector/${encodeURIComponent(route.sectorName.toLowerCase())}`)}>{route.sectorName}</Link>
                  </td>
                  {showActions ? (
                    <td className="options-cell">
                      <div className="routes-page__row-actions">
                        {isEmptySectorRow ? null : <SendRouteButton size="md" route={route} />}
                        {canEdit ? (
                          <RoutesPageListOptionsMenu
                            label={
                              isEmptySectorRow
                                ? `Options for ${route.sectorName}`
                                : `Options for ${route.name}`
                            }
                            disabled={editors.saving}
                            onEditRoute={isEmptySectorRow ? undefined : () => openRouteDetails(route)}
                            onEditSector={() => openSectorDetails(route)}
                          />
                        ) : null}
                      </div>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {sortedRoutes.length === 0 && (
          <div className="no-routes">No routes found</div>
        )}
        <Pager items={sortedRoutes} onPageItemsChange={setPagedRoutes} />
      </div>
      {editors.dialogs}
    </div>
  );
};

export default RoutesPage;
