import type { RouteFeedFilter } from '@crag-to-all/shared-crag';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import type { AuditFilters } from './audit';
import { reportError } from './errorReporter';
import type { ActivityFilters } from './moderation';

const queryDefaults = {
  queries: {
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: 'always' as const,
  },
  mutations: {
    retry: false,
    networkMode: 'always' as const,
  },
};

/**
 * Reports a failed query or mutation that is a bug, such as "returned an
 * unexpected response". The reporter skips API error responses, which
 * crag-api has logged, and network failures.
 */
function buildQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: queryDefaults,
    queryCache: new QueryCache({
      onError: (error, query) => {
        reportError(error, 'query', { context: { queryKey: String(query.queryKey[0]) } });
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        const mutationKey = mutation.options.mutationKey?.[0];
        reportError(error, 'mutation', mutationKey ? { context: { mutationKey: String(mutationKey) } } : {});
      },
    }),
  });
}

export const queryKeys = {
  /** Matches every signed-in and signed-out catalog query. */
  cragsAll: ['crags'] as const,
  crags: (uid: string | null) => ['crags', uid] as const,
  /** Matches every cached crag. */
  cragDetails: ['crag'] as const,
  /** Matches every viewer's copy of this crag. */
  cragAll: (cragId: string) => ['crag', cragId] as const,
  crag: (cragId: string, uid: string | null = null) => ['crag', cragId, uid] as const,
  cragMembers: (cragId: string) => ['crag-members', cragId] as const,
  /** The signed-in user's logbook. */
  myAscents: (uid: string) => ['my-ascents', uid] as const,
  /** Matches both filters of a route's feed. */
  routeFeedAll: (routeId: string) => ['route-feed', routeId] as const,
  routeFeed: (routeId: string, filter: RouteFeedFilter) => ['route-feed', routeId, filter] as const,
  /** Matches every route's feed. */
  routeFeeds: ['route-feed'] as const,
  /** Matches every page of the moderation activity, whatever the filters. */
  activityAll: ['activity'] as const,
  /** The activity the filters keep. */
  activity: (filters: ActivityFilters) => ['activity', filters] as const,
  /** Matches every page of the audit log, whatever the filters. */
  auditAll: ['audit'] as const,
  audit: (filters: AuditFilters, cursor: string | null, limit: number) => (
    ['audit', filters, cursor, limit] as const
  ),
};

export const queryClient = buildQueryClient();

export function createAppQueryClient(): QueryClient {
  return buildQueryClient();
}
