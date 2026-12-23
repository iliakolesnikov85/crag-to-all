import { ROUTE_COMMENT_MAX_LENGTH } from '@crag-to-all/shared-crag';
import React, { useId, useRef, useState } from 'react';
import Button from '../ui/Button';

interface RouteCommentFormProps {
  /** Names the text box for screen readers. */
  label: string;
  submitLabel: string;
  initialComment?: string;
  placeholder?: string;
  busy: boolean;
  error?: string | null;
  /** Resolves true once saved. The box then empties for the next comment. */
  onSubmit: (comment: string) => Promise<boolean>;
  onCancel?: () => void;
}

/** A text box for a new route comment, or for an edit of one. */
function RouteCommentForm({
  label,
  submitLabel,
  initialComment = '',
  placeholder,
  busy,
  error,
  onSubmit,
  onCancel,
}: RouteCommentFormProps) {
  const fieldId = useId();
  const [text, setText] = useState(initialComment);
  // A second click can land before `busy` renders.
  const submittingRef = useRef(false);
  const comment = text.trim();

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!comment || busy || submittingRef.current) return;
    submittingRef.current = true;
    try {
      if (await onSubmit(comment)) setText('');
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <form className="route-comment-form" onSubmit={(event) => void handleSubmit(event)}>
      <label className="route-comment-form__label" htmlFor={fieldId}>
        {label}
      </label>
      <textarea
        id={fieldId}
        className="route-comment-form__input"
        value={text}
        placeholder={placeholder}
        maxLength={ROUTE_COMMENT_MAX_LENGTH}
        rows={3}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
      />
      {error ? <p className="route-comment-form__error" role="alert">{error}</p> : null}
      <div className="route-comment-form__actions">
        {onCancel ? (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={busy || !comment}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export default RouteCommentForm;
