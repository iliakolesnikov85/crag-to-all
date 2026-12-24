import type { RouteFeedFilter } from '@crag-to-all/shared-crag';
import React, { useId, useState } from 'react';
import { useCreateRouteComment, useRouteFeed } from '../../api/useRouteFeed';
import { isAuthEnabled } from '../../auth/config';
import { useAuthSession, useCanManageCrag } from '../../auth/useAuthSession';
import { useOnlineStatus } from '../../utils/browser/useOnlineStatus';
import SignInButton from '../auth/SignInButton';
import Button from '../ui/Button';
import ChoiceGroup, { type ChoiceOption } from '../ui/ChoiceGroup';
import RouteCommentForm from './RouteCommentForm';
import RouteFeedEntry from './RouteFeedEntry';
import './RouteFeed.scss';

const FILTER_OPTIONS: readonly ChoiceOption<RouteFeedFilter>[] = [
  { value: 'comments', label: 'Comments' },
  { value: 'all', label: 'All Ascents' },
];

const EMPTY_MESSAGES: Readonly<Record<RouteFeedFilter, string>> = {
  comments: 'No comments yet.',
  all: 'No ascents or comments yet.',
};

const LOAD_FAILED_MESSAGE = 'Comments and ascents could not be loaded.';
const REFRESH_FAILED_MESSAGE = 'Comments and ascents could not be refreshed, so this list may be out of date.';
const POST_FAILED_MESSAGE = 'The comment could not be posted.';

interface RouteFeedProps {
  routeId: string;
  cragId: string;
}

interface FeedErrorProps {
  message: string;
  retrying: boolean;
  onRetry: () => void;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function FeedError({ message, retrying, onRetry }: FeedErrorProps) {
  return (
    <div className="route-feed__error" role="alert">
      <span>{message}</span>
      <Button variant="secondary" size="sm" disabled={retrying} onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

/**
 * A route's comments and every climber's ascents, newest first. `Comments`
 * shows comments and ascents with a comment or a grade of the climber's,
 * `All Ascents` every ascent too.
 * A signed-in user adds a comment here. Online only.
 */
function RouteFeed({ routeId, cragId }: RouteFeedProps) {
  const headingId = useId();
  const [filter, setFilter] = useState<RouteFeedFilter>('comments');
  const online = useOnlineStatus();
  const account = useAuthSession();
  const viewerUid = account?.uid ?? null;
  const superadmin = account?.superadmin === true;
  const canModerate = useCanManageCrag(cragId);
  const feed = useRouteFeed(routeId, filter);
  const create = useCreateRouteComment(routeId);
  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];

  const postComment = async (comment: string): Promise<boolean> => {
    try {
      await create.mutateAsync(comment);
      return true;
    } catch (error) {
      console.error(`${POST_FAILED_MESSAGE}:`, error);
      return false;
    }
  };

  let composer: React.ReactNode = null;
  if (online && viewerUid) {
    composer = (
      <RouteCommentForm
        label="Add a comment"
        submitLabel="Post"
        placeholder="Conditions, beta, a loose hold..."
        busy={create.isPending}
        error={create.isError ? errorText(create.error, POST_FAILED_MESSAGE) : null}
        onSubmit={postComment}
      />
    );
  } else if (online && isAuthEnabled()) {
    composer = (
      <div className="route-feed__sign-in">
        <span>Sign in to comment.</span>
        <SignInButton />
      </div>
    );
  }

  let body: React.ReactNode;
  if (!online) {
    body = <p className="route-feed__status">Comments and ascents load when you are online.</p>;
  } else if (feed.isPending) {
    body = <p className="route-feed__status">Loading...</p>;
  } else if (feed.isError && items.length === 0) {
    body = (
      <FeedError
        message={errorText(feed.error, LOAD_FAILED_MESSAGE)}
        retrying={feed.isFetching}
        onRetry={() => void feed.refetch()}
      />
    );
  } else if (items.length === 0) {
    body = <p className="route-feed__status">{EMPTY_MESSAGES[filter]}</p>;
  } else {
    body = (
      <>
        {/* Such as after a post: the comment was saved, but the list could not load it. */}
        {feed.isRefetchError ? (
          <FeedError message={REFRESH_FAILED_MESSAGE} retrying={feed.isFetching} onRetry={() => void feed.refetch()} />
        ) : null}
        <ol className="route-feed__list">
          {items.map((item) => (
            <RouteFeedEntry
              key={`${item.kind}:${item.id}`}
              item={item}
              routeId={routeId}
              cragId={cragId}
              viewerUid={viewerUid}
              canModerate={canModerate}
              showAuthorActivity={superadmin}
              online={online}
            />
          ))}
        </ol>
        {feed.isFetchNextPageError ? (
          <p className="route-feed__error" role="alert">{errorText(feed.error, LOAD_FAILED_MESSAGE)}</p>
        ) : null}
        {feed.hasNextPage ? (
          <Button
            variant="secondary"
            size="sm"
            className="route-feed__more"
            disabled={feed.isFetchingNextPage}
            onClick={() => void feed.fetchNextPage()}
          >
            {feed.isFetchingNextPage ? 'Loading...' : 'Show more'}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <section className="route-feed" aria-labelledby={headingId}>
      <div className="route-feed__header">
        <h3 id={headingId} className="route-feed__title">Comments & ascents</h3>
        <ChoiceGroup
          label="Show"
          options={FILTER_OPTIONS}
          selected={[filter]}
          disabled={!online}
          onToggle={setFilter}
        />
      </div>
      {composer}
      {body}
    </section>
  );
}

export default RouteFeed;
