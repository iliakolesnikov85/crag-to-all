import React, { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError } from '../api/apiError';
import { activityFiltersToSearch, readActivityFilters, type ActivityFilters } from '../api/moderation';
import { useActivity } from '../api/useActivity';
import { useAuthReady, useAuthSession } from '../auth/useAuthSession';
import ActivityEntry from '../components/moderation/ActivityEntry';
import ActivityFilterBar from '../components/moderation/ActivityFilterBar';
import AuthorCard from '../components/moderation/AuthorCard';
import Button from '../components/ui/Button';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import { usePageHead } from '../utils/browser/usePageHead';
import NotFound from './NotFound';
import './ActivityPage.scss';

const PAGE_HEAD = {
  title: 'Activity - Crag Explorer',
  description: 'The latest comments and ascents, for moderation.',
  noindex: true,
};

const LOAD_FAILED_MESSAGE = 'Failed to load the activity.';

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function emptyText(filters: ActivityFilters): string {
  const byAuthor = Boolean(filters.uid || filters.email);
  if (byAuthor && filters.day) return 'This user wrote nothing on that day.';
  if (byAuthor) return 'This user has written nothing.';
  if (filters.day) return 'Nothing written on that day.';
  return 'Nothing written yet.';
}

/**
 * Moderation, for superadmins: the comments and ascents of every crag, the
 * latest written first, on one day or every day. A click on an author, or a
 * search by their email, lists only theirs, with Block.
 */
const ActivityPage: React.FC = () => {
  usePageHead(() => PAGE_HEAD, []);
  const account = useAuthSession();
  const authReady = useAuthReady();
  const online = useOnlineStatus();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = activityFiltersToSearch(readActivityFilters(searchParams)).toString();
  const filters = useMemo(() => readActivityFilters(new URLSearchParams(search)), [search]);
  const activity = useActivity(filters);

  if (!authReady) {
    return (
      <div className="page activity-page">
        <p className="activity-page__status" role="status">Loading...</p>
      </div>
    );
  }
  if (account?.superadmin !== true) return <NotFound />;

  const pages = activity.data?.pages ?? [];
  const items = pages.flatMap((page) => page.items);
  const author = pages[0]?.author;
  const byAuthor = Boolean(filters.uid || filters.email);
  const unknownEmail = Boolean(filters.email)
    && activity.error instanceof ApiError
    && activity.error.status === 404;

  let body: React.ReactNode;
  if (!online) {
    body = <p className="activity-page__status">The activity loads when you are online.</p>;
  } else if (activity.isPending) {
    body = <p className="activity-page__status" role="status">Loading the activity...</p>;
  } else if (unknownEmail && items.length === 0) {
    body = (
      <p className="activity-page__status" role="status">
        No account uses {filters.email}. The search needs the whole address.
      </p>
    );
  } else if (activity.isError && items.length === 0) {
    body = (
      <div className="activity-page__error" role="alert">
        <span>{errorText(activity.error, LOAD_FAILED_MESSAGE)}</span>
        <Button variant="secondary" size="sm" disabled={activity.isFetching} onClick={() => void activity.refetch()}>
          Retry
        </Button>
      </div>
    );
  } else {
    body = (
      <>
        {author ? <AuthorCard key={author.uid} author={author} viewerUid={account.uid} online={online} /> : null}
        {items.length === 0 ? (
          <p className="activity-page__status">{emptyText(filters)}</p>
        ) : (
          <ol className="activity-page__list">
            {items.map((item) => (
              <ActivityEntry key={`${item.kind}:${item.id}`} item={item} linkAuthor={!byAuthor} online={online} />
            ))}
          </ol>
        )}
        {activity.isFetchNextPageError ? (
          <p className="activity-page__error" role="alert">{errorText(activity.error, LOAD_FAILED_MESSAGE)}</p>
        ) : null}
        {activity.hasNextPage ? (
          <Button
            variant="secondary"
            size="sm"
            className="activity-page__more"
            disabled={activity.isFetchingNextPage}
            onClick={() => void activity.fetchNextPage()}
          >
            {activity.isFetchingNextPage ? 'Loading...' : 'Show more'}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <div className="page activity-page">
      <div className="activity-page__header">
        <h1 className="activity-page__title">Activity</h1>
        {online ? (
          <Button
            variant="secondary"
            size="sm"
            className="activity-page__refresh"
            disabled={activity.isFetching}
            onClick={() => void activity.refetch()}
          >
            Refresh
          </Button>
        ) : null}
      </div>
      <ActivityFilterBar
        filters={filters}
        authorEmail={author?.email}
        onChange={(next) => setSearchParams(activityFiltersToSearch(next))}
      />
      {body}
    </div>
  );
};

export default ActivityPage;
