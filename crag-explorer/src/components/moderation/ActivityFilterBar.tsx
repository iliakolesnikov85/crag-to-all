import { useId, useState, type FormEvent } from 'react';
import { MdClose } from 'react-icons/md';
import type { ActivityFilters } from '../../api/moderation';
import { localDay } from '../../utils/common/formatDate';
import Button from '../ui/Button';
import './ActivityFilterBar.scss';

interface ActivityFilterBarProps {
  filters: ActivityFilters;
  /** The listed author's email. The email field shows it when the author was picked by uid. */
  authorEmail?: string | null;
  onChange: (next: ActivityFilters) => void;
}

function withDay(filters: ActivityFilters, day: string): ActivityFilters {
  const next: ActivityFilters = { ...filters };
  if (day) {
    next.day = day;
  } else {
    delete next.day;
  }
  return next;
}

/** A new email names a new author, so it replaces the author picked by uid. */
function withEmail(filters: ActivityFilters, email: string): ActivityFilters {
  return {
    ...(email ? { email } : {}),
    ...(filters.day ? { day: filters.day } : {}),
  };
}

/**
 * The day the activity was written, and the author by their whole email. An
 * author picked by a click on their name shows here by email too, so clearing
 * the field drops them either way.
 */
function ActivityFilterBar({ filters, authorEmail, onChange }: ActivityFilterBarProps) {
  const idPrefix = useId();
  const [today] = useState(() => localDay(new Date()));
  const shownEmail = filters.email ?? (filters.uid ? authorEmail : null) ?? '';
  const [emailDraft, setEmailDraft] = useState(shownEmail);
  const [syncedEmail, setSyncedEmail] = useState(shownEmail);
  if (shownEmail !== syncedEmail) {
    // The author changed elsewhere, such as a click on a name, Clear filters, or Back.
    setSyncedEmail(shownEmail);
    setEmailDraft(shownEmail);
  }

  const commitEmail = () => {
    const value = emailDraft.trim();
    if (value !== shownEmail) onChange(withEmail(filters, value));
  };

  const onEmailSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    commitEmail();
  };

  const hasFilters = Boolean(filters.uid || filters.email || filters.day);

  return (
    <div className="activity-filters">
      <label className="activity-filters__field" htmlFor={`${idPrefix}-day`}>
        <span className="activity-filters__label">Written on</span>
        <input
          id={`${idPrefix}-day`}
          type="date"
          className="activity-filters__input"
          value={filters.day ?? ''}
          max={today}
          onChange={(event) => onChange(withDay(filters, event.target.value))}
        />
      </label>

      <form className="activity-filters__field activity-filters__email" role="search" onSubmit={onEmailSubmit}>
        <label className="activity-filters__label" htmlFor={`${idPrefix}-email`}>Author's email</label>
        <div className="activity-filters__email-row">
          <input
            id={`${idPrefix}-email`}
            type="search"
            inputMode="email"
            autoComplete="off"
            className="activity-filters__input"
            placeholder="name@example.com"
            value={emailDraft}
            onChange={(event) => setEmailDraft(event.target.value)}
            onBlur={commitEmail}
          />
          {emailDraft ? (
            <button
              type="button"
              className="activity-filters__clear-email"
              aria-label="Clear email"
              onClick={() => {
                setEmailDraft('');
                if (filters.email || filters.uid) onChange(withEmail(filters, ''));
              }}
            >
              <MdClose aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </form>

      {hasFilters ? (
        <Button variant="ghost" size="sm" className="activity-filters__clear" onClick={() => onChange({})}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}

export default ActivityFilterBar;
