import { cragPagePath, type ActivityAscent, type ActivityItem } from '@crag-to-all/shared-crag';
import { useState } from 'react';
import { MdMoreVert } from 'react-icons/md';
import { Link } from 'react-router';
import { useDeleteActivityItem } from '../../api/useActivity';
import { confirm } from '../../context/ConfirmContext';
import { formatDateTime } from '../../utils/common/formatDate';
import { routePath, sectorPath } from '../../utils/routes/routePaths';
import AscentTypeBadge from '../ascents/AscentTypeBadge';
import RouteRating from '../routes/RouteRating';
import Button from '../ui/Button';
import OptionsMenu from '../ui/OptionsMenu';

const UNNAMED_AUTHOR = 'Climber';
const GONE_ROUTE = 'Removed route';

const ENTRY_NOUNS: Readonly<Record<ActivityItem['kind'], string>> = {
  comment: 'comment',
  ascent: 'ascent',
};

interface ActivityEntryProps {
  item: ActivityItem;
  /** Shows the author as a link to their activity. Off when the list is theirs already. */
  linkAuthor: boolean;
  /** Deleting needs the network. */
  online: boolean;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * Crag, sector, and route. A route that is there now links to its page. A
 * gone one shows its name as it was, when the item kept it.
 */
function RouteTrail({ route }: { route: ActivityItem['route'] }) {
  const cragPath = cragPagePath(route.cragId);
  const { id, name, sectorName } = route;
  const live = id !== null && name !== null && sectorName !== null;
  return (
    <span className="activity-entry__route">
      {route.cragName ? <Link className="link" to={cragPath}>{route.cragName}</Link> : <span>{route.cragId}</span>}
      {' / '}
      {live ? (
        <>
          <Link className="link" to={`${cragPath}${sectorPath(sectorName)}`}>{sectorName}</Link>
          {' / '}
          <Link className="link" to={`${cragPath}${routePath(sectorName, name)}`}>{name}</Link>
        </>
      ) : (
        <span className="activity-entry__gone">
          {sectorName && name ? `${sectorName} / ${name} (removed)` : GONE_ROUTE}
        </span>
      )}
    </span>
  );
}

function AscentDetails({ item }: { item: ActivityAscent }) {
  return (
    <span className="activity-entry__ascent">
      <AscentTypeBadge type={item.type} />
      <span className="activity-entry__meta">{item.date}</span>
      {item.tries === undefined ? null : <span className="activity-entry__meta">{item.tries} tries</span>}
      {item.gradeOpinion ? <span className="activity-entry__meta">Felt {item.gradeOpinion}</span> : null}
      <RouteRating rating={item.rating} />
    </span>
  );
}

/** One comment or ascent of the moderation activity, when it was last written, with Delete. */
function ActivityEntry({ item, linkAuthor, online }: ActivityEntryProps) {
  const remove = useDeleteActivityItem();
  const [actionError, setActionError] = useState<string | null>(null);
  const noun = ENTRY_NOUNS[item.kind];
  const author = item.author.name ?? UNNAMED_AUTHOR;
  const authorHref = `/admin/activity?uid=${encodeURIComponent(item.author.uid)}`;
  // The list is in order of the last write, so an old post edited into spam shows at the top.
  const edited = item.updatedAt !== item.createdAt;

  const handleDelete = async () => {
    const confirmed = await confirm({
      title: `Delete ${noun}`,
      message: `Delete the ${noun} by ${author}?`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    setActionError(null);
    const failed = `The ${noun} could not be deleted.`;
    try {
      await remove.mutateAsync(item);
    } catch (error) {
      console.error(`${failed}:`, error);
      setActionError(errorText(error, failed));
    }
  };

  return (
    <li className={`activity-entry activity-entry--${item.kind}`}>
      <div className="activity-entry__header">
        {linkAuthor ? (
          <Link className="link activity-entry__author" to={authorHref}>{author}</Link>
        ) : <span className="activity-entry__author">{author}</span>}
        {item.author.email ? <span className="activity-entry__email">{item.author.email}</span> : null}
        {item.author.blocked ? <span className="activity-entry__badge">Blocked</span> : null}
        <time
          className="activity-entry__date"
          dateTime={item.updatedAt}
          title={edited ? `Written ${formatDateTime(item.createdAt)}` : undefined}
        >
          {formatDateTime(item.updatedAt)}{edited ? ' (edited)' : ''}
        </time>
        {online ? (
          <OptionsMenu
            label={`Options for the ${noun} by ${author}`}
            disabled={remove.isPending}
            overlay
            className="activity-entry__menu"
            items={[{ label: 'Delete', onSelect: () => void handleDelete() }]}
            renderButton={({ open, ...buttonProps }) => (
              <Button type="button" iconOnly size="sm" variant="ghost" active={open} {...buttonProps}>
                <MdMoreVert aria-hidden="true" />
              </Button>
            )}
          />
        ) : null}
      </div>
      <div className="activity-entry__where">
        <span className="activity-entry__kind">{item.kind === 'comment' ? 'Comment on' : 'Ascent of'}</span>
        <RouteTrail route={item.route} />
      </div>
      {item.kind === 'ascent' ? <AscentDetails item={item} /> : null}
      {item.comment ? <p className="activity-entry__text">{item.comment}</p> : null}
      {actionError ? <p className="activity-entry__error" role="alert">{actionError}</p> : null}
    </li>
  );
}

export default ActivityEntry;
