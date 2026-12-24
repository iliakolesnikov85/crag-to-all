import type { RouteFeedAscent, RouteFeedItem } from '@crag-to-all/shared-crag';
import { useState } from 'react';
import { MdMoreVert } from 'react-icons/md';
import { useNavigate } from 'react-router';
import { useDeleteRouteAscent } from '../../api/useAscents';
import { useDeleteRouteComment, useUpdateRouteComment } from '../../api/useRouteFeed';
import { confirm } from '../../context/ConfirmContext';
import AscentTypeBadge from '../ascents/AscentTypeBadge';
import Button from '../ui/Button';
import OptionsMenu from '../ui/OptionsMenu';
import RouteCommentForm from './RouteCommentForm';
import RouteRating from './RouteRating';

const UNNAMED_AUTHOR = 'Climber';
const SAVE_FAILED_MESSAGE = 'The comment could not be saved.';

/** What each kind of entry is called in its menu, its confirm, and its errors. */
const ENTRY_NOUNS: Readonly<Record<RouteFeedItem['kind'], string>> = {
  comment: 'comment',
  ascent: 'ascent',
};

interface RouteFeedEntryProps {
  item: RouteFeedItem;
  routeId: string;
  /** The route's crag, whose ascent count a deleted ascent lowers. */
  cragId: string;
  /** The signed-in user, or null. Their own comments get Edit and Delete. */
  viewerUid: string | null;
  /**
   * An owner or admin of the crag, or a superadmin, may delete anyone's
   * comment or ascent. Climbers edit their own ascents from the checkmark and the logbook.
   */
  canModerate: boolean;
  /** A superadmin gets Author's activity, the moderation list of the author's posts. */
  showAuthorActivity: boolean;
  /** Edits and deletes need the network. */
  online: boolean;
}

interface EntryMenuProps {
  label: string;
  disabled: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onAuthorActivity?: () => void;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function AscentDetails({ item }: { item: RouteFeedAscent }) {
  const tries = item.tries === undefined ? null : `${item.tries} tries`;
  const felt = item.gradeOpinion ? `Felt ${item.gradeOpinion}` : null;
  return (
    <span className="route-feed-entry__ascent">
      <AscentTypeBadge type={item.type} />
      {tries ? <span className="route-feed-entry__meta">{tries}</span> : null}
      {felt ? <span className="route-feed-entry__meta">{felt}</span> : null}
      <RouteRating rating={item.rating} />
    </span>
  );
}

function EntryMenu({ label, disabled, onEdit, onDelete, onAuthorActivity }: EntryMenuProps) {
  return (
    <OptionsMenu
      label={label}
      disabled={disabled}
      overlay
      className="route-feed-entry__menu"
      items={[
        ...(onEdit ? [{ label: 'Edit', onSelect: onEdit }] : []),
        ...(onDelete ? [{ label: 'Delete', onSelect: onDelete }] : []),
        ...(onAuthorActivity ? [{ label: 'Author\'s activity', onSelect: onAuthorActivity }] : []),
      ]}
      renderButton={({ open, ...buttonProps }) => (
        <Button type="button" iconOnly size="sm" variant="ghost" active={open} {...buttonProps}>
          <MdMoreVert aria-hidden="true" />
        </Button>
      )}
    />
  );
}

/** One comment or ascent of a route's feed. */
function RouteFeedEntry({
  item,
  routeId,
  cragId,
  viewerUid,
  canModerate,
  showAuthorActivity,
  online,
}: RouteFeedEntryProps) {
  const navigate = useNavigate();
  const update = useUpdateRouteComment(routeId);
  const removeComment = useDeleteRouteComment(routeId);
  const removeAscent = useDeleteRouteAscent({ id: routeId, cragId });
  const remove = item.kind === 'comment' ? removeComment : removeAscent;
  const [editing, setEditing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const noun = ENTRY_NOUNS[item.kind];
  const author = item.author.name ?? UNNAMED_AUTHOR;
  // A comment's day is the UTC day it was written, the day the feed sorts it by.
  const day = item.kind === 'ascent' ? item.date : item.createdAt.slice(0, 10);
  const own = viewerUid !== null && viewerUid === item.author.uid;
  const editable = item.kind === 'comment' && own;
  const deletable = editable || canModerate;
  const showMenu = online && (deletable || showAuthorActivity) && !editing;
  const busy = update.isPending || remove.isPending;

  const save = async (comment: string): Promise<boolean> => {
    if (item.kind !== 'comment') return false;
    try {
      await update.mutateAsync({ commentId: item.id, comment });
      setEditing(false);
      return true;
    } catch (error) {
      console.error(`${SAVE_FAILED_MESSAGE}:`, error);
      return false;
    }
  };

  const startEdit = () => {
    update.reset();
    // A failed delete's message would stay under the edited comment.
    setActionError(null);
    setEditing(true);
  };

  const handleDelete = async () => {
    const confirmed = await confirm({
      title: `Delete ${noun}`,
      message: own ? `Delete your ${noun}?` : `Delete the ${noun} by ${author}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    setActionError(null);
    const failed = `The ${noun} could not be deleted.`;
    try {
      await remove.mutateAsync(item.id);
    } catch (error) {
      console.error(`${failed}:`, error);
      setActionError(errorText(error, failed));
    }
  };

  return (
    <li className={`route-feed-entry route-feed-entry--${item.kind}`}>
      <div className="route-feed-entry__header">
        <span className="route-feed-entry__author">{author}</span>
        <time className="route-feed-entry__date" dateTime={day}>{day}</time>
        {item.kind === 'ascent' ? <AscentDetails item={item} /> : null}
        {showMenu ? (
          <EntryMenu
            label={own ? `Options for your ${noun} of ${day}` : `Options for the ${noun} by ${author}`}
            disabled={busy}
            onEdit={editable ? startEdit : undefined}
            onDelete={deletable ? () => void handleDelete() : undefined}
            onAuthorActivity={showAuthorActivity
              ? () => navigate(`/admin/activity?uid=${encodeURIComponent(item.author.uid)}`)
              : undefined}
          />
        ) : null}
      </div>
      {editing && item.kind === 'comment' ? (
        <RouteCommentForm
          label="Edit your comment"
          submitLabel="Save"
          initialComment={item.comment}
          busy={update.isPending}
          error={update.isError ? errorText(update.error, SAVE_FAILED_MESSAGE) : null}
          onSubmit={save}
          onCancel={() => setEditing(false)}
        />
      ) : item.comment ? (
        <p className="route-feed-entry__text">{item.comment}</p>
      ) : null}
      {actionError ? <p className="route-feed-entry__error" role="alert">{actionError}</p> : null}
    </li>
  );
}

export default RouteFeedEntry;
