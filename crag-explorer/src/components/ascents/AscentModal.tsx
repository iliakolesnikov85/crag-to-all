import {
  ASCENT_COMMENT_MAX_LENGTH,
  ascentTypesFor,
  type AscentType,
  type AscentView,
} from '@crag-to-all/shared-crag';
import React, { useId, useRef, useState } from 'react';
import { useCreateAscent, useDeleteAscent, useRouteAscents, useUpdateAscent } from '../../api/useAscents';
import { confirm } from '../../context/ConfirmContext';
import type { Route } from '../../types';
import {
  ASCENT_TYPE_LABELS,
  EARLIEST_ASCENT_DAY,
  ascentDraft,
  buildAscentWrite,
  gradeOpinionChoices,
  sameAscentDraft,
  type AscentDraft,
  type AscentDraftErrors,
} from '../../utils/ascents/ascentDraft';
import { localDay } from '../../utils/common/formatDate';
import RouteRating from '../routes/RouteRating';
import Button from '../ui/Button';
import ChoiceGroup from '../ui/ChoiceGroup';
import Modal from '../ui/Modal';
import './AscentModal.scss';

const LEAVE_MESSAGE = 'Leave this ascent? Your unsaved changes will be lost.';
const SAVE_FAILED_MESSAGE = 'Failed to save the ascent';
const DELETE_FAILED_MESSAGE = 'Failed to delete the ascent';

/** The route fields the modal reads. */
type AscentModalRoute = Pick<Route, 'id' | 'name' | 'grade' | 'type'>;

interface AscentModalProps {
  route: AscentModalRoute;
  /** The ascent to edit, or null to log a new one. */
  ascent: AscentView | null;
  onClose: () => void;
  /** Offered while editing: log a new ascent of the same route instead. */
  onLogAnother?: () => void;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function inputClass(invalid: boolean): string {
  return invalid ? 'ascent-modal__input is-invalid' : 'ascent-modal__input';
}

/** Logs a new ascent of a route, or edits or deletes one of the signed-in user's. */
function AscentModal({ route, ascent, onClose, onLogAnother }: AscentModalProps) {
  const formId = useId().replace(/:/g, '');
  const dateId = `${formId}-date`;
  const triesId = `${formId}-tries`;
  const gradeId = `${formId}-grade`;
  const commentId = `${formId}-comment`;
  const dateErrorId = `${formId}-date-error`;
  const typeErrorId = `${formId}-type-error`;
  const triesErrorId = `${formId}-tries-error`;
  const [today] = useState(() => localDay(new Date()));
  const [initialDraft] = useState(() => ascentDraft(ascent, today));
  const [draft, setDraft] = useState<AscentDraft>(initialDraft);
  const [fieldErrors, setFieldErrors] = useState<AscentDraftErrors>({});
  const [error, setError] = useState<string | null>(null);
  // A second click can land before the pending state renders.
  const busyRef = useRef(false);
  // The checkmark has loaded the logbook, so this reads the cache. The API checks the day again.
  const routeAscents = useRouteAscents(route.id);
  const createMutation = useCreateAscent();
  const updateMutation = useUpdateAscent();
  const deleteMutation = useDeleteAscent();
  const saving = createMutation.isPending || updateMutation.isPending;
  const busy = saving || deleteMutation.isPending;
  const allowedTypes = ascentTypesFor(route.type);
  // From the starting grade, so a grade off the scale stays to choose again.
  const grades = gradeOpinionChoices(initialDraft.gradeOpinion);

  const updateDraft = (patch: Partial<AscentDraft>, ...fields: Array<keyof AscentDraftErrors>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (fields.length === 0) return;
    setFieldErrors((current) => {
      if (!fields.some((field) => current[field])) return current;
      const next = { ...current };
      for (const field of fields) delete next[field];
      return next;
    });
  };

  /** Runs `leave` at once, or after a confirm when the form has unsaved changes. */
  const leaveDraft = (leave: () => void) => {
    if (busyRef.current) return;
    if (sameAscentDraft(draft, initialDraft)) {
      leave();
      return;
    }
    void confirm({
      title: 'Leave this ascent?',
      message: LEAVE_MESSAGE,
      confirmLabel: 'Leave',
      destructive: true,
    }).then((confirmed) => {
      if (confirmed) leave();
    });
  };

  const runBusy = async (task: () => Promise<void>, fallback: string) => {
    busyRef.current = true;
    setError(null);
    try {
      await task();
      onClose();
    } catch (taskError) {
      console.error(`${fallback}:`, taskError);
      setError(errorText(taskError, fallback));
    } finally {
      busyRef.current = false;
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    const takenDays = (routeAscents.data ?? [])
      .filter((item) => item.id !== ascent?.id)
      .map((item) => item.date);
    const result = buildAscentWrite(draft, { allowedTypes, today: localDay(new Date()), takenDays });
    if (!result.ok) {
      setFieldErrors(result.errors);
      return;
    }
    setFieldErrors({});
    const { write } = result;
    void runBusy(async () => {
      if (ascent) {
        await updateMutation.mutateAsync({ ascentId: ascent.id, write });
      } else {
        await createMutation.mutateAsync({ routeId: route.id, write });
      }
    }, SAVE_FAILED_MESSAGE);
  };

  const handleDelete = async () => {
    if (!ascent || busyRef.current) return;
    const confirmed = await confirm({
      title: 'Delete ascent',
      message: `Delete your ascent of "${route.name}" on ${ascent.date}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed || busyRef.current) return;
    await runBusy(() => deleteMutation.mutateAsync(ascent.id), DELETE_FAILED_MESSAGE);
  };

  const chooseType = (type: AscentType) => {
    updateDraft({ type }, 'type', 'tries');
  };

  return (
    <Modal
      open
      title={ascent ? 'Edit ascent' : 'Log ascent'}
      closeOnBackdrop={false}
      onClose={() => leaveDraft(onClose)}
      footer={
        <>
          {ascent ? (
            <Button
              type="button"
              variant="danger"
              className="ascent-modal__delete"
              onClick={() => void handleDelete()}
              disabled={busy}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" onClick={() => leaveDraft(onClose)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {saving ? 'Saving...' : 'Save'}
          </Button>
        </>
      }
    >
      {/* The date's min and max shape the picker. The form's own messages say what to fix. */}
      <form id={formId} className="ascent-modal" noValidate onSubmit={handleSubmit}>
        <p className="ascent-modal__route">
          <span className="ascent-modal__route-name">{route.name}</span>
          {route.grade ? <span className="ascent-modal__route-grade">{route.grade}</span> : null}
        </p>
        {ascent && onLogAnother ? (
          <p className="ascent-modal__logged">
            Logged on {ascent.date}.{' '}
            <button
              type="button"
              className="ascent-modal__link"
              disabled={busy}
              onClick={() => leaveDraft(onLogAnother)}
            >
              Log another ascent
            </button>
          </p>
        ) : null}
        {error ? (
          <p className="ascent-modal__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="ascent-modal__row">
          <div className="ascent-modal__field">
            <label className="ascent-modal__label" htmlFor={dateId}>
              Date
            </label>
            <input
              id={dateId}
              type="date"
              className={inputClass(Boolean(fieldErrors.date))}
              value={draft.date}
              min={EARLIEST_ASCENT_DAY}
              max={today}
              disabled={busy}
              aria-invalid={fieldErrors.date ? true : undefined}
              aria-describedby={fieldErrors.date ? dateErrorId : undefined}
              onChange={(event) => updateDraft({ date: event.target.value }, 'date')}
            />
            {fieldErrors.date ? (
              <p id={dateErrorId} className="ascent-modal__field-error">
                {fieldErrors.date}
              </p>
            ) : null}
          </div>
          {draft.type === 'redpoint' ? (
            <div className="ascent-modal__field">
              <label className="ascent-modal__label" htmlFor={triesId}>
                Tries
              </label>
              <input
                id={triesId}
                className={inputClass(Boolean(fieldErrors.tries))}
                inputMode="numeric"
                autoComplete="off"
                value={draft.tries}
                disabled={busy}
                aria-invalid={fieldErrors.tries ? true : undefined}
                aria-describedby={fieldErrors.tries ? triesErrorId : undefined}
                onChange={(event) => updateDraft({ tries: event.target.value }, 'tries')}
              />
              {fieldErrors.tries ? (
                <p id={triesErrorId} className="ascent-modal__field-error">
                  {fieldErrors.tries}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="ascent-modal__field">
          <ChoiceGroup
            label="Ascent type"
            options={allowedTypes.map((type) => ({ value: type, label: ASCENT_TYPE_LABELS[type] }))}
            selected={draft.type ? [draft.type] : []}
            disabled={busy}
            onToggle={chooseType}
          />
          {fieldErrors.type ? (
            <p id={typeErrorId} className="ascent-modal__field-error" role="alert">
              {fieldErrors.type}
            </p>
          ) : null}
        </div>
        <div className="ascent-modal__row">
          <div className="ascent-modal__field">
            <label className="ascent-modal__label" htmlFor={gradeId}>
              Your grade
            </label>
            <select
              id={gradeId}
              className="ascent-modal__input"
              value={draft.gradeOpinion}
              disabled={busy}
              onChange={(event) => updateDraft({ gradeOpinion: event.target.value })}
            >
              {grades.map((grade) => (
                <option key={grade} value={grade}>
                  {grade}
                </option>
              ))}
            </select>
          </div>
          <div className="ascent-modal__field">
            <span className="ascent-modal__label">Rating</span>
            <RouteRating
              rating={draft.rating}
              disabled={busy}
              onChange={(rating) => updateDraft({ rating })}
            />
          </div>
        </div>
        <div className="ascent-modal__field">
          <label className="ascent-modal__label" htmlFor={commentId}>
            Comment
          </label>
          <textarea
            id={commentId}
            className="ascent-modal__input ascent-modal__comment"
            value={draft.comment}
            maxLength={ASCENT_COMMENT_MAX_LENGTH}
            rows={3}
            disabled={busy}
            onChange={(event) => updateDraft({ comment: event.target.value })}
          />
        </div>
      </form>
    </Modal>
  );
}

export type { AscentModalRoute };

export default AscentModal;
