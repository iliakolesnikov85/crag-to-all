import type { AscentView } from '@crag-to-all/shared-crag';
import React, { useMemo, useState } from 'react';
import { useDeleteAscent, useMyAscents } from '../api/useAscents';
import { useAuthReady, useAuthSession, useCanLogAscents } from '../auth/useAuthSession';
import AscentModal from '../components/ascents/AscentModal';
import AscentsFilter from '../components/ascents/AscentsFilter';
import AscentsTable from '../components/ascents/AscentsTable';
import SignInButton from '../components/auth/SignInButton';
import Button from '../components/ui/Button';
import Pager from '../components/ui/Pager';
import { confirm } from '../context/ConfirmContext';
import {
  applyAscentFilters,
  EMPTY_ASCENT_FILTERS,
  type AscentFilters,
} from '../utils/ascents/ascentsFilter';
import {
  DEFAULT_ASCENT_SORT,
  nextAscentSort,
  sortAscents,
  type AscentSort,
  type AscentSortField,
} from '../utils/ascents/ascentsSort';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import { usePageHead } from '../utils/browser/usePageHead';
import './AscentsPage.scss';

const PAGE_HEAD = {
  title: 'Ascents - Crag Explorer',
  description: 'Your logbook of the routes you climbed.',
  noindex: true,
};

const NO_ASCENTS: readonly AscentView[] = [];
const DELETE_FAILED_MESSAGE = 'Failed to delete the ascent';
const LOAD_FAILED_MESSAGE = 'Failed to load your ascents.';

/** An ascent open in Edit ascent. Only an ascent whose route is there now can be edited. */
interface Editing {
  ascent: AscentView;
  routeId: string;
}

interface PageFrameProps {
  /** How many ascents show, beside the title. */
  count?: string;
  children: React.ReactNode;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function countText(shown: number, total: number): string {
  const noun = total === 1 ? 'ascent' : 'ascents';
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`;
}

function PageFrame({ count, children }: PageFrameProps) {
  return (
    <div className="page ascents-page">
      <div className="ascents-page__header">
        <h1 className="ascents-page__title">Ascents</h1>
        {count ? <span className="ascents-page__count">{count}</span> : null}
      </div>
      {children}
    </div>
  );
}

/** The signed-in user's logbook: loads it, filters and sorts it, and edits or deletes an ascent. */
function Logbook() {
  const ascentsQuery = useMyAscents();
  const online = useOnlineStatus();
  const canEdit = useCanLogAscents();
  const deleteMutation = useDeleteAscent();
  const [filters, setFilters] = useState<AscentFilters>(EMPTY_ASCENT_FILTERS);
  const [expanded, setExpanded] = useState(false);
  const [sort, setSort] = useState<AscentSort>(DEFAULT_ASCENT_SORT);
  const [pageRows, setPageRows] = useState<AscentView[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const all = ascentsQuery.data ?? NO_ASCENTS;
  const filtered = useMemo(() => applyAscentFilters(all, filters), [all, filters]);
  const sorted = useMemo(() => sortAscents(filtered.ascents, sort), [filtered.ascents, sort]);

  const handleSort = (field: AscentSortField) => setSort((current) => nextAscentSort(current, field));

  const handleEdit = (ascent: AscentView) => {
    if (ascent.route.id === null) return;
    setActionError(null);
    setEditing({ ascent, routeId: ascent.route.id });
  };

  const handleDelete = async (ascent: AscentView) => {
    const confirmed = await confirm({
      title: 'Delete ascent',
      message: `Delete your ascent of "${ascent.route.name}" on ${ascent.date}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    setActionError(null);
    try {
      await deleteMutation.mutateAsync(ascent.id);
    } catch (error) {
      console.error(`${DELETE_FAILED_MESSAGE}:`, error);
      setActionError(errorText(error, DELETE_FAILED_MESSAGE));
    }
  };

  const loadError = ascentsQuery.isError ? (
    <div className="ascents-page__error" role="alert">
      <span>{errorText(ascentsQuery.error, LOAD_FAILED_MESSAGE)}</span>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void ascentsQuery.refetch()}
        disabled={ascentsQuery.isFetching}
      >
        Retry
      </Button>
    </div>
  ) : null;

  if (!ascentsQuery.data) {
    let status: React.ReactNode = null;
    if (!ascentsQuery.isError) {
      status = online ? 'Loading your ascents...' : 'Your ascents load when you are online.';
    }
    return (
      <PageFrame>
        {loadError}
        {status ? <p className="ascents-page__status" role="status">{status}</p> : null}
      </PageFrame>
    );
  }

  if (all.length === 0) {
    return (
      <PageFrame>
        {loadError}
        <p className="ascents-page__status">No ascents yet. Log one with the checkmark on a route.</p>
      </PageFrame>
    );
  }

  return (
    <PageFrame count={countText(sorted.length, all.length)}>
      <AscentsFilter
        filters={filters}
        onChange={setFilters}
        sort={sort}
        onSort={handleSort}
        grades={filtered.grades}
        gradeRange={filtered.gradeRange}
        routeTypes={filtered.routeTypes}
        activeCount={filtered.activeCount}
        expanded={expanded}
        onExpandedChange={setExpanded}
      />

      {loadError}
      {actionError ? <p className="ascents-page__error" role="alert">{actionError}</p> : null}

      <div className="ascents-page__table-wrap">
        <AscentsTable
          ascents={pageRows}
          sort={sort}
          onSort={handleSort}
          showActions={canEdit}
          busy={deleteMutation.isPending}
          onEdit={handleEdit}
          onDelete={(ascent) => void handleDelete(ascent)}
        />
        {sorted.length === 0 ? (
          <p className="ascents-page__empty">No ascents match these filters.</p>
        ) : null}
        <Pager items={sorted} onPageItemsChange={setPageRows} />
      </div>

      {editing ? (
        <AscentModal
          key={editing.ascent.id}
          route={{
            id: editing.routeId,
            name: editing.ascent.route.name,
            grade: editing.ascent.route.grade,
            type: editing.ascent.route.type,
          }}
          ascent={editing.ascent}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </PageFrame>
  );
}

/** `/me/ascents`: every ascent the signed-in user logged. */
const AscentsPage: React.FC = () => {
  usePageHead(() => PAGE_HEAD, []);
  const authReady = useAuthReady();
  const signedIn = useAuthSession() !== null;

  if (!authReady) {
    return (
      <PageFrame>
        <p className="ascents-page__status" role="status">Loading...</p>
      </PageFrame>
    );
  }
  if (!signedIn) {
    return (
      <PageFrame>
        <div className="ascents-page__sign-in">
          <p className="ascents-page__status">Sign in to see your ascents.</p>
          <SignInButton />
        </div>
      </PageFrame>
    );
  }
  return <Logbook />;
};

export default AscentsPage;
