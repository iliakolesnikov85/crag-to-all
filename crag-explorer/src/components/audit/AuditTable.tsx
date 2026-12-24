import type { AuditEntryView } from '@crag-to-all/shared-crag';
import { Fragment } from 'react';
import Button from '../ui/Button';
import {
  ACTION_LABELS,
  SUB_ACTION_LABELS,
  TARGET_TYPE_LABELS,
  actorLabel,
  formatAuditTime,
  groupSubChanges,
  summarizeChanges,
  targetLabel,
} from './auditFormat';
import './AuditTable.scss';

/** Route names shown per sub-action line. Details lists them all. */
const MAX_ROUTES_PER_LINE = 3;

interface AuditTableProps {
  entries: readonly AuditEntryView[];
  /** Crag names by id, for crags the list knows. */
  cragNames: ReadonlyMap<string, string>;
  onFilter: (key: AuditRowFilterKey, value: string, label: string) => void;
  onOpen: (entry: AuditEntryView) => void;
}

function ActorCell({ entry, onFilter }: Pick<AuditTableProps, 'onFilter'> & { entry: AuditEntryView }) {
  const { actor } = entry;
  if (actor.type === 'system') {
    return (
      <>
        {actor.name} <span className="audit-table__badge">system</span>
      </>
    );
  }
  const label = actorLabel(entry);
  return (
    <>
      <button
        type="button"
        className="audit-table__filter"
        title={`Show only changes by ${actor.email ?? actor.uid}`}
        onClick={() => onFilter('uid', actor.uid, label)}
      >
        {label}
      </button>
      {actor.superadmin ? <span className="audit-table__badge">superadmin</span> : null}
    </>
  );
}

/** The entry's action, with a line per route sub-action under it, such as `↳ Route deleted: Classic`. */
function ActionCell({ entry, onFilter }: Pick<AuditTableProps, 'onFilter'> & { entry: AuditEntryView }) {
  const groups = groupSubChanges(entry);
  return (
    <>
      {ACTION_LABELS[entry.action]}
      {groups.length > 0 ? (
        <ul className="audit-table__sub-actions">
          {groups.map(({ action, routes }) => {
            const more = routes.length - MAX_ROUTES_PER_LINE;
            return (
              <li key={action} className="audit-table__sub-action">
                <span className="audit-table__sub-arrow" aria-hidden="true">↳</span>
                {SUB_ACTION_LABELS[action]}:{' '}
                {routes.slice(0, MAX_ROUTES_PER_LINE).map((route, index) => (
                  <Fragment key={route.id}>
                    {index > 0 ? ', ' : null}
                    <button
                      type="button"
                      className="audit-table__filter"
                      title={`Show only changes to the route ${route.label}`}
                      onClick={() => onFilter('routeId', route.id, route.label)}
                    >
                      {route.label}
                    </button>
                  </Fragment>
                ))}
                {more > 0 ? ` +${more} more` : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}

function AuditTable({ entries, cragNames, onFilter, onOpen }: AuditTableProps) {
  return (
    <table className="audit-table">
      <thead>
        <tr>
          <th>When</th>
          <th>Crag</th>
          <th>Who</th>
          <th>Action</th>
          <th>Target</th>
          <th>Changes</th>
          <th className="audit-table__details">
            <span className="audit-table__sr-only">Details</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => {
          const { cragId } = entry;
          const cragName = cragId ? cragNames.get(cragId) ?? cragId : '';
          const target = targetLabel(entry);
          const action = ACTION_LABELS[entry.action];
          const when = formatAuditTime(entry.ts);
          const summary = summarizeChanges(entry);
          return (
            <tr key={entry.id}>
              <td className="audit-table__when">
                <time dateTime={entry.ts} title={entry.ts}>{when}</time>
              </td>
              <td className="audit-table__crag">
                {cragId ? (
                  <button
                    type="button"
                    className="audit-table__filter"
                    title="Show only this crag"
                    onClick={() => onFilter('cragId', cragId, cragName)}
                  >
                    {cragName}
                  </button>
                ) : '—'}
              </td>
              <td className="audit-table__who">
                <ActorCell entry={entry} onFilter={onFilter} />
              </td>
              <td className="audit-table__action">
                <ActionCell entry={entry} onFilter={onFilter} />
              </td>
              <td className="audit-table__target">
                <span className="audit-table__target-type">{TARGET_TYPE_LABELS[entry.target.type]}</span>{' '}
                <button
                  type="button"
                  className="audit-table__filter"
                  title={`Show only changes to ${entry.target.id}`}
                  onClick={() => onFilter('targetId', entry.target.id, target)}
                >
                  {target}
                </button>
              </td>
              <td className={`audit-table__summary${summary ? '' : ' audit-table__summary--empty'}`}>
                {summary || '—'}
              </td>
              <td className="audit-table__details">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpen(entry)}
                  aria-label={`Details: ${action}, ${target}, ${when}`}
                >
                  Details
                </Button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The filters a table cell can set: the crag, the actor, the target, or a route of a row. */
export type AuditRowFilterKey = 'cragId' | 'uid' | 'targetId' | 'routeId';

export default AuditTable;
