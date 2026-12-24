import type { ActivityItem } from '@crag-to-all/shared-crag';
import { useInfiniteQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAuthSession } from '../auth/useAuthSession';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import { deleteAscent } from './ascents';
import { blockUser, listActivity, unblockUser, type ActivityFilters } from './moderation';
import { queryKeys } from './queryClient';
import { deleteRouteComment } from './routeFeed';
import { forgetAscent } from './useAscents';

/** The mutation waits, so its button stays busy until the list shows the change. */
function refreshActivity(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.activityAll });
}

/** The comments and ascents the filters keep, a page at a time. Superadmin only, and online. */
export function useActivity(filters: ActivityFilters) {
  const superadmin = useAuthSession()?.superadmin === true;
  const online = useOnlineStatus();
  return useInfiniteQuery({
    queryKey: queryKeys.activity(filters),
    queryFn: ({ pageParam, signal }) => listActivity(filters, pageParam, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: superadmin && online,
  });
}

/** Deletes one comment or ascent, with the same API a route's feed uses. */
export function useDeleteActivityItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['activity-delete'],
    mutationFn: async (item: ActivityItem) => {
      if (item.kind === 'comment') {
        await deleteRouteComment(item.id);
      } else {
        await deleteAscent(item.id);
      }
    },
    onSuccess: async (_result, item) => {
      if (item.kind === 'ascent') {
        await forgetAscent(queryClient, item.route, item.id);
      } else if (item.route.id !== null) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.routeFeedAll(item.route.id) });
      }
      await refreshActivity(queryClient);
    },
  });
}

/** A block deletes the user's comments and ascents on every route, so every feed loads again. */
export function useBlockUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['user-block'],
    mutationFn: (uid: string) => blockUser(uid),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.routeFeeds });
      return refreshActivity(queryClient);
    },
  });
}

export function useUnblockUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['user-unblock'],
    mutationFn: (uid: string) => unblockUser(uid),
    onSuccess: () => refreshActivity(queryClient),
  });
}
