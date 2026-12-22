import type { AscentView } from '@crag-to-all/shared-crag';
import React, { useState } from 'react';
import { MdCheck } from 'react-icons/md';
import { useRouteAscents } from '../../api/useAscents';
import { useAuthSession, useCanLogAscents } from '../../auth/useAuthSession';
import AscentModal, { type AscentModalRoute } from './AscentModal';
import './SendRouteButton.scss';

/** `sm` in a sector's route list, `md` in the routes table, `lg` beside a route's title. */
type SendRouteButtonSize = 'sm' | 'md' | 'lg';

/** A new ascent, or the user's newest ascent of the route. */
type ModalState = { ascent: AscentView | null } | null;

interface SendRouteButtonProps {
  route: AscentModalRoute;
  size: SendRouteButtonSize;
}

/**
 * Keeps clicks here from reaching the page: React sends events from the
 * modal's portal up through this component, and a sector's route row
 * toggles its highlight on click.
 */
function stopPropagation(event: React.SyntheticEvent) {
  event.stopPropagation();
}

function buttonLabel(routeName: string, loadFailed: boolean, sent: boolean): string {
  if (loadFailed) return `Your ascents of ${routeName} did not load`;
  return sent ? `Edit your ascent of ${routeName}` : `Log an ascent of ${routeName}`;
}

function SendRouteControl({ route, size }: SendRouteButtonProps) {
  const canLog = useCanLogAscents();
  const ascentsQuery = useRouteAscents(route.id);
  const [modal, setModal] = useState<ModalState>(null);
  const latest = ascentsQuery.data?.[0] ?? null;
  const sent = latest !== null;
  const label = buttonLabel(route.name, ascentsQuery.isError, sent);
  const editing = modal?.ascent ?? null;

  // An open modal stays when the network drops, so the draft and a failed save's message stay on screen.
  if (!canLog && !modal) return null;

  return (
    <span className="send-route" onClick={stopPropagation}>
      {canLog ? (
        <button
          type="button"
          className={`send-route__button send-route__button--${size}${sent ? ' is-sent' : ''}`}
          aria-label={label}
          title={label}
          // Without the logbook, a click could log a second ascent by mistake.
          // A failed load is tried again when the next checkmark mounts.
          disabled={!ascentsQuery.isSuccess}
          onClick={() => setModal({ ascent: latest })}
        >
          <MdCheck aria-hidden="true" />
        </button>
      ) : null}
      {modal ? (
        <AscentModal
          key={editing?.id ?? 'new'}
          route={route}
          ascent={editing}
          onClose={() => setModal(null)}
          onLogAnother={editing ? () => setModal({ ascent: null }) : undefined}
        />
      ) : null}
    </span>
  );
}

/**
 * The checkmark of a route: grey before the signed-in user logs an ascent of
 * it, green after. A click logs one, or edits the newest. Hidden when signed
 * out and offline.
 */
function SendRouteButton(props: SendRouteButtonProps) {
  const signedIn = useAuthSession() !== null;
  if (!signedIn) return null;
  return <SendRouteControl {...props} />;
}

export default SendRouteButton;
