import type { AuditEntryView } from '@crag-to-all/shared-crag';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  AUDIT_PAGE_SIZES,
  auditFiltersToSearch,
  listAuditEntries,
  readAuditFilters,
  type AuditFilters,
} from '../api/audit';
import { queryKeys } from '../api/queryClient';
import { useCragsQuery } from '../api/useCragsQuery';
import type { AuthAccount } from '../auth/session';
import { useAuthReady, useAuthSession, useCanViewAudit } from '../auth/useAuthSession';
import AuditEntryDialog from '../components/audit/AuditEntryDialog';
import AuditFilterBar from '../components/audit/AuditFilterBar';
import AuditTable, { type AuditRowFilterKey } from '../components/audit/AuditTable';
import { actorLabel, targetLabel } from '../components/audit/auditFormat';
import Button from '../components/ui/Button';
import PagerNav from '../components/ui/PagerNav';
import { useCursorPages } from '../utils/common/useCursorPages';
import { usePageHead } from '../utils/browser/usePageHead';
import type { Crag } from '../types';
import NotFound from './NotFound';
import './AuditPage.scss';

const PAGE_HEAD = {
  title: 'Audit log - Crag Explorer',
  description: 'Who changed what in the crag guidebooks, and when.',
  noindex: true,
};

const ROLES_PENDING_MESSAGE = 'Loading your crag roles... If this stays, reload the page.';
const DEFAULT_PAGE_SIZE = 50;
/** Pages already loaded are history: reuse them for a minute when paging back. Refresh reloads. */
const AUDIT_STALE_MS = 60_000;

type ChipLabels = Partial<Record<'uid' | 'targetId' | 'routeId', string>>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to load the audit log.';
}

/**
 * The crags this account may filter by: every crag for a superadmin, else the
 * crags it owns or administers. A selected crag missing from the list, such
 * as a deleted one, is kept so the select can show it.
 */
function cragOptions(
  account: AuthAccount | null,
  crags: readonly Crag[],
  selected: string | undefined,
): Array<{ id: string; name: string }> {
  const names = new Map(crags.map((crag) => [crag.id, crag.cragName]));
  const ids = account?.superadmin
    ? crags.map((crag) => crag.id)
    : Object.entries(account?.roles ?? {})
      .filter(([, role]) => role === 'owner' || role === 'admin')
      .map(([cragId]) => cragId);
  if (selected && !ids.includes(selected)) ids.push(selected);
  return ids
    .map((id) => ({ id, name: names.get(id) ?? id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A chip names what a row click chose, else what a loaded entry calls the id, else nothing. */
function chipLabels(
  filters: AuditFilters,
  entries: readonly AuditEntryView[],
  clicked: Record<string, string>,
): ChipLabels {
  const labels: ChipLabels = {};
  const { uid, targetId, routeId } = filters;
  if (uid) {
    const entry = entries.find((item) => item.actor.type === 'user' && item.actor.uid === uid);
    labels.uid = clicked[`uid:${uid}`] ?? (entry ? actorLabel(entry) : undefined);
  }
  if (targetId) {
    const entry = entries.find((item) => item.target.id === targetId);
    labels.targetId = clicked[`targetId:${targetId}`] ?? (entry ? targetLabel(entry) : undefined);
  }
  if (routeId) {
    const named = entries
      .flatMap((item) => item.subChanges ?? [])
      .find((change) => change.id === routeId && change.label);
    labels.routeId = clicked[`routeId:${routeId}`] ?? named?.label;
  }
  return labels;
}

const AuditPage: React.FC = () => {
  usePageHead(() => PAGE_HEAD, []);
  const canView = useCanViewAudit();
  const account = useAuthSession();
  const authReady = useAuthReady();
  const cragsQuery = useCragsQuery();
  const queryClient = useQueryClient();
  const pageSizeId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = auditFiltersToSearch(readAuditFilters(searchParams)).toString();
  const filters = useMemo(() => readAuditFilters(new URLSearchParams(search)), [search]);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const { page, cursor, totalPages, setPage, recordNext } = useCursorPages(`${search}|${limit}`);
  const [openEntry, setOpenEntry] = useState<AuditEntryView | null>(null);
  const [clickedLabels, setClickedLabels] = useState<Record<string, string>>({});

  const auditQuery = useQuery({
    queryKey: queryKeys.audit(filters, cursor, limit),
    queryFn: ({ signal }) => listAuditEntries(filters, cursor, limit, { signal }),
    enabled: canView,
    staleTime: AUDIT_STALE_MS,
    placeholderData: keepPreviousData,
  });
  const { data, isPlaceholderData } = auditQuery;

  useEffect(() => {
    if (data && !isPlaceholderData) recordNext(page, data.nextCursor);
  }, [data, isPlaceholderData, page, recordNext]);

  if (!canView) {
    // Before sign-in answers, or on the basic account a slow sign-in opens
    // with, the crag roles are not known yet. They also stay unknown when their read failed.
    const rolesUnknown = !authReady || (account !== null && !account.superadmin && account.roles === null);
    if (!rolesUnknown) return <NotFound />;
    return (
      <div className="page audit">
        <p className="audit__status" role="status">{ROLES_PENDING_MESSAGE}</p>
      </div>
    );
  }

  const crags = cragsQuery.data ?? [];
  const cragNames = new Map(crags.map((crag) => [crag.id, crag.cragName]));
  const entries = data?.entries ?? [];

  const setFilters = (next: AuditFilters) => {
    setSearchParams(auditFiltersToSearch(next));
  };

  const filterByRow = (key: AuditRowFilterKey, value: string, label: string) => {
    if (key !== 'cragId') {
      setClickedLabels((prev) => ({ ...prev, [`${key}:${value}`]: label }));
    }
    setFilters({ ...filters, [key]: value });
  };

  const refresh = () => {
    setPage(1);
    void queryClient.invalidateQueries({ queryKey: queryKeys.auditAll });
  };

  return (
    <div className="page audit">
      <div className="audit__header">
        <h1 className="audit__title">Audit log</h1>
        <div className="audit__toolbar">
          <label className="audit__page-size" htmlFor={pageSizeId}>
            Rows
            <select
              id={pageSizeId}
              value={limit}
              onChange={(event) => setLimit(Number(event.target.value))}
            >
              {AUDIT_PAGE_SIZES.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </label>
          <Button variant="secondary" size="sm" onClick={refresh} disabled={auditQuery.isFetching}>
            Refresh
          </Button>
        </div>
      </div>

      <AuditFilterBar
        filters={filters}
        cragOptions={cragOptions(account, crags, filters.cragId)}
        chipLabels={chipLabels(filters, entries, clickedLabels)}
        onChange={setFilters}
      />

      {auditQuery.isPending ? <p className="audit__status">Loading the audit log...</p> : null}
      {auditQuery.isError ? (
        <p className="audit__error" role="alert">{errorText(auditQuery.error)}</p>
      ) : null}
      {data && !auditQuery.isError && entries.length === 0 ? (
        <p className="audit__status">No entries match these filters.</p>
      ) : null}

      {entries.length > 0 && !auditQuery.isError ? (
        <div className={`audit__table-wrap${isPlaceholderData ? ' is-loading' : ''}`} aria-busy={isPlaceholderData}>
          <AuditTable entries={entries} cragNames={cragNames} onFilter={filterByRow} onOpen={setOpenEntry} />
        </div>
      ) : null}

      {totalPages > 1 ? (
        <PagerNav
          currentPage={page}
          totalPages={totalPages}
          onPageChange={setPage}
          disabled={isPlaceholderData}
        />
      ) : null}

      {openEntry ? (
        <AuditEntryDialog
          entry={openEntry}
          cragName={openEntry.cragId ? cragNames.get(openEntry.cragId) : undefined}
          onClose={() => setOpenEntry(null)}
        />
      ) : null}
    </div>
  );
};

export default AuditPage;
