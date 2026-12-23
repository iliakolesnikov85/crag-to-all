import { cragPagePath, type AscentRouteView, type AscentView } from '@crag-to-all/shared-crag';
import { MdArrowDownward, MdArrowUpward, MdMoreVert } from 'react-icons/md';
import { Link } from 'react-router';
import { ASCENT_TYPE_LABELS } from '../../utils/ascents/ascentDraft';
import type { AscentSort, AscentSortField } from '../../utils/ascents/ascentsSort';
import { routePath, sectorPath } from '../../utils/routes/routePaths';
import { getCragImageUrl, getCragTopoThumbUrl } from '../../utils/storage/firebaseStorage';
import GalleryPhoto from '../gallery/GalleryPhoto';
import RouteRating from '../routes/RouteRating';
import Button from '../ui/Button';
import OptionsMenu from '../ui/OptionsMenu';
import './AscentsTable.scss';

const COLUMNS: ReadonlyArray<{ field: AscentSortField; label: string; className: string }> = [
  { field: 'route', label: 'Route', className: 'ascents-table__route' },
  { field: 'grade', label: 'Grade', className: 'ascents-table__grade' },
  { field: 'crag', label: 'Crag', className: 'ascents-table__crag' },
  { field: 'routeType', label: 'Type', className: 'ascents-table__type' },
  { field: 'date', label: 'Ascent date', className: 'ascents-table__date' },
  { field: 'ascentType', label: 'Ascent type', className: 'ascents-table__ascent-type' },
];

interface AscentsTableProps {
  ascents: readonly AscentView[];
  sort: AscentSort;
  onSort: (field: AscentSortField) => void;
  /** Row menus with Edit and Delete. Hidden offline. */
  showActions: boolean;
  /** Disables the row menus, such as while a delete runs. */
  busy?: boolean;
  /** Offered only for an ascent whose route is there now. */
  onEdit: (ascent: AscentView) => void;
  onDelete: (ascent: AscentView) => void;
}

interface AscentRowMenuProps {
  ascent: AscentView;
  disabled: boolean;
  onEdit: (ascent: AscentView) => void;
  onDelete: (ascent: AscentView) => void;
}

interface AscentRowProps extends Omit<AscentRowMenuProps, 'disabled'> {
  showActions: boolean;
  busy: boolean;
}

function routeHref(route: AscentRouteView): string {
  return `${cragPagePath(route.cragId)}${routePath(route.sectorName, route.name)}`;
}

/** The route's first topo, else the full topo, else an empty square. */
function RouteThumb({ route }: { route: AscentRouteView }) {
  if (!route.topoImageFile) {
    return <span className="ascents-table__thumb" aria-hidden="true" />;
  }
  return (
    <GalleryPhoto
      key={`${route.cragId}/${route.topoImageFile}`}
      className="ascents-table__thumb"
      sources={[
        getCragTopoThumbUrl(route.cragId, route.topoImageFile),
        getCragImageUrl(route.cragId, route.topoImageFile),
      ]}
      alt=""
      loading="lazy"
    />
  );
}

function AscentRowMenu({ ascent, disabled, onEdit, onDelete }: AscentRowMenuProps) {
  const editable = ascent.route.id !== null;
  return (
    <OptionsMenu
      label={`Options for your ascent of ${ascent.route.name} on ${ascent.date}`}
      disabled={disabled}
      overlay
      items={[
        ...(editable ? [{ label: 'Edit', onSelect: () => onEdit(ascent) }] : []),
        { label: 'Delete', onSelect: () => onDelete(ascent) },
      ]}
      renderButton={({ open, ...buttonProps }) => (
        <Button type="button" iconOnly size="sm" variant="ghost" active={open} {...buttonProps}>
          <MdMoreVert aria-hidden="true" />
        </Button>
      )}
    />
  );
}

function AscentRow({ ascent, showActions, busy, onEdit, onDelete }: AscentRowProps) {
  const { route } = ascent;
  const gone = route.id === null;
  const cragPath = cragPagePath(route.cragId);
  return (
    <tr>
      <td className="ascents-table__route">
        <div className="ascents-table__route-cell">
          <RouteThumb route={route} />
          <div className="ascents-table__route-text">
            <div className="ascents-table__route-name">
              {gone ? <span>{route.name}</span> : <Link className="link" to={routeHref(route)}>{route.name}</Link>}
              <RouteRating rating={ascent.rating} />
            </div>
            <div className="ascents-table__route-meta">
              {gone ? (
                <span>{route.sectorName}</span>
              ) : (
                <Link className="link" to={`${cragPath}${sectorPath(route.sectorName)}`}>{route.sectorName}</Link>
              )}
              <span className="ascents-table__meta-crag"> · {route.cragName}</span>
              {gone ? <span className="ascents-table__removed">Route removed</span> : null}
            </div>
          </div>
        </div>
      </td>
      <td className="ascents-table__grade">{route.grade || '?'}</td>
      <td className="ascents-table__crag">
        <Link className="link" to={cragPath}>{route.cragName}</Link>
      </td>
      <td className="ascents-table__type">{route.type ?? '—'}</td>
      <td className="ascents-table__date">{ascent.date}</td>
      <td className="ascents-table__ascent-type">
        <span className={`ascent-type-badge ascent-type-badge--${ascent.type}`}>
          {ASCENT_TYPE_LABELS[ascent.type]}
        </span>
      </td>
      {showActions ? (
        <td className="ascents-table__actions">
          <AscentRowMenu ascent={ascent} disabled={busy} onEdit={onEdit} onDelete={onDelete} />
        </td>
      ) : null}
    </tr>
  );
}

/** The logbook as a table with sortable columns. */
function AscentsTable({ ascents, sort, onSort, showActions, busy = false, onEdit, onDelete }: AscentsTableProps) {
  return (
    <table className="ascents-table">
      <thead>
        <tr>
          {COLUMNS.map(({ field, label, className }) => {
            const active = sort.field === field;
            const ascending = sort.direction === 'asc';
            return (
              <th
                key={field}
                className={className}
                aria-sort={active ? (ascending ? 'ascending' : 'descending') : undefined}
              >
                <button type="button" className="ascents-table__sort" onClick={() => onSort(field)}>
                  {label}
                  {active ? (
                    ascending
                      ? <MdArrowUpward className="ascents-table__sort-icon" aria-hidden="true" />
                      : <MdArrowDownward className="ascents-table__sort-icon" aria-hidden="true" />
                  ) : null}
                </button>
              </th>
            );
          })}
          {showActions ? <th className="ascents-table__actions" aria-label="Actions" /> : null}
        </tr>
      </thead>
      <tbody>
        {ascents.map((ascent) => (
          <AscentRow
            key={ascent.id}
            ascent={ascent}
            showActions={showActions}
            busy={busy}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </tbody>
    </table>
  );
}

export default AscentsTable;
