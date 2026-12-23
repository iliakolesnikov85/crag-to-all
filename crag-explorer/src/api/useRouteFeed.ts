import type { RouteFeedFilter } from '@crag-to-all/shared-crag';
import { useInfiniteQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import { queryKeys } from './queryClient';
import { createRouteComment, deleteRouteComment, getRouteFeed, updateRouteComment } from './routeFeed';

interface UpdateCommentInput {
  commentId: string;
  comment: string;
}

/** Both filters show comments. The mutation waits, so the form stays busy until the feed shows the change. */
function refreshFeed(queryClient: QueryClient, routeId: string): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.routeFeedAll(routeId) });
}

/** A route's comments and ascents, a page at a time, newest first. Disabled offline. */
export function useRouteFeed(routeId: string, filter: RouteFeedFilter) {
  const online = useOnlineStatus();
  return useInfiniteQuery({
    queryKey: queryKeys.routeFeed(routeId, filter),
    queryFn: ({ pageParam, signal }) => getRouteFeed(routeId, filter, pageParam, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: online,
  });
}

export function useCreateRouteComment(routeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['route-comment-create'],
    mutationFn: (comment: string) => createRouteComment(routeId, comment),
    onSuccess: () => refreshFeed(queryClient, routeId),
  });
}

export function useUpdateRouteComment(routeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['route-comment-update'],
    mutationFn: ({ commentId, comment }: UpdateCommentInput) => updateRouteComment(commentId, comment),
    onSuccess: () => refreshFeed(queryClient, routeId),
  });
}

export function useDeleteRouteComment(routeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['route-comment-delete'],
    mutationFn: (commentId: string) => deleteRouteComment(commentId),
    onSuccess: () => refreshFeed(queryClient, routeId),
  });
}
