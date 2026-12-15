import { useId, useState, type FormEvent } from 'react';
import { MdClose } from 'react-icons/md';
import type { AuditFilterKey, AuditFilters } from '../../api/audit';
import Button from '../ui/Button';
import { ACTION_OPTIONS, actionOptionValue, filtersWithActionOption } from './auditFormat';
import './AuditFilterBar.scss';

/** Leads a nested option. Non-breaking, since a browser strips ordinary spaces from option text. */
const OPTION_INDENT = '    ';

interface AuditFilterBarProps {
  filters: AuditFilters;
  /** The crags this user may filter by, in display order. */
  cragOptions: ReadonlyArray<{ id: string; name: string }>;
  /** Names for the `uid`, `targetId`, and `routeId` chips. A missing one shows the raw id. */
  chipLabels: { uid?: string; targetId?: string; routeId?: string };
  onChange: (next: AuditFilters) => void;
}

function withFilter(filters: AuditFilters, key: AuditFilterKey, value: string | undefined): AuditFilters {
  const next: AuditFilters = { ...filters };
  if (value) {
    (next as Record<AuditFilterKey, string>)[key] = value;
  } else {
    delete next[key];
  }
  return next;
}

function FilterChip({ label, onRemove, removeLabel }: { label: string; onRemove: () => void; removeLabel: string }) {
  return (
    <span className="audit-filters__chip">
      {label}
      <button type="button" className="audit-filters__chip-remove" onClick={onRemove} aria-label={removeLabel}>
        <MdClose aria-hidden="true" />
      </button>
    </span>
  );
}

function AuditFilterBar({ filters, cragOptions, chipLabels, onChange }: AuditFilterBarProps) {
  const idPrefix = useId();
  const [emailDraft, setEmailDraft] = useState(filters.email ?? '');
  const [syncedEmail, setSyncedEmail] = useState(filters.email);
  if (filters.email !== syncedEmail) {
    // The email filter changed elsewhere, such as Clear filters or Back.
    setSyncedEmail(filters.email);
    setEmailDraft(filters.email ?? '');
  }

  const set = (key: AuditFilterKey, value: string | undefined) => onChange(withFilter(filters, key, value));

  const commitEmail = () => {
    const value = emailDraft.trim();
    if (value !== (filters.email ?? '')) set('email', value || undefined);
  };

  const onEmailSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    commitEmail();
  };

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <div className="audit-filters">
      <div className="audit-filters__fields">
        <label className="audit-filters__field" htmlFor={`${idPrefix}-crag`}>
          <span className="audit-filters__label">Crag</span>
          <select
            id={`${idPrefix}-crag`}
            className="audit-filters__input"
            value={filters.cragId ?? ''}
            onChange={(event) => set('cragId', event.target.value || undefined)}
          >
            <option value="">All crags</option>
            {cragOptions.map((crag) => (
              <option key={crag.id} value={crag.id}>{crag.name}</option>
            ))}
          </select>
        </label>

        <label className="audit-filters__field" htmlFor={`${idPrefix}-action`}>
          <span className="audit-filters__label">Action</span>
          <select
            id={`${idPrefix}-action`}
            className="audit-filters__input"
            value={actionOptionValue(filters)}
            onChange={(event) => onChange(filtersWithActionOption(filters, event.target.value))}
          >
            <option value="">All actions</option>
            {ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.depth > 0 ? `${OPTION_INDENT}${option.label}` : option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="audit-filters__field" htmlFor={`${idPrefix}-from`}>
          <span className="audit-filters__label">From</span>
          <input
            id={`${idPrefix}-from`}
            type="date"
            className="audit-filters__input"
            value={filters.from ?? ''}
            max={filters.to}
            onChange={(event) => set('from', event.target.value || undefined)}
          />
        </label>

        <label className="audit-filters__field" htmlFor={`${idPrefix}-to`}>
          <span className="audit-filters__label">To</span>
          <input
            id={`${idPrefix}-to`}
            type="date"
            className="audit-filters__input"
            value={filters.to ?? ''}
            min={filters.from}
            onChange={(event) => set('to', event.target.value || undefined)}
          />
        </label>

        <form className="audit-filters__field audit-filters__email" role="search" onSubmit={onEmailSubmit}>
          <label className="audit-filters__label" htmlFor={`${idPrefix}-email`}>Changed by email</label>
          <div className="audit-filters__email-row">
            <input
              id={`${idPrefix}-email`}
              type="search"
              inputMode="email"
              autoComplete="off"
              className="audit-filters__input"
              placeholder="name@example.com"
              value={emailDraft}
              onChange={(event) => setEmailDraft(event.target.value)}
              onBlur={commitEmail}
            />
            {emailDraft ? (
              <button
                type="button"
                className="audit-filters__clear-email"
                aria-label="Clear email"
                onClick={() => {
                  setEmailDraft('');
                  set('email', undefined);
                }}
              >
                <MdClose aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </form>
      </div>

      {hasFilters ? (
        <div className="audit-filters__chips">
          {filters.uid ? (
            <FilterChip
              label={`Who: ${chipLabels.uid ?? filters.uid}`}
              removeLabel="Remove the who filter"
              onRemove={() => set('uid', undefined)}
            />
          ) : null}
          {filters.targetId ? (
            <FilterChip
              label={`Target: ${chipLabels.targetId ?? filters.targetId}`}
              removeLabel="Remove the target filter"
              onRemove={() => set('targetId', undefined)}
            />
          ) : null}
          {filters.routeId ? (
            <FilterChip
              label={`Route: ${chipLabels.routeId ?? filters.routeId}`}
              removeLabel="Remove the route filter"
              onRemove={() => set('routeId', undefined)}
            />
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => onChange({})}>
            Clear filters
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export default AuditFilterBar;
