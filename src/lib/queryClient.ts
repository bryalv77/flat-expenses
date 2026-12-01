import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { ApiError } from './http';
import { appLog } from './sentry';

const describeError = (error: unknown) =>
  error instanceof ApiError
    ? { error_name: error.name, error_code: error.message, http_status: error.status }
    : { error_name: error instanceof Error ? error.name : 'UnknownError', error_message: error instanceof Error ? error.message : String(error) };

/** Offline-friendly defaults: cached data is reused, failures retry with backoff. */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 404)) return;
      appLog.warn('Query failed', { query_key: JSON.stringify(query.queryKey), ...describeError(error) });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      appLog.error('Mutation failed', {
        mutation_key: mutation.options.mutationKey ? JSON.stringify(mutation.options.mutationKey) : 'anonymous',
        ...describeError(error),
      });
    },
  }),
  defaultOptions: {
    queries: {
      // Cached data stays fresh for 5 minutes and never refetches just because the window/tab regained focus
      // (mutations invalidate explicitly).
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      gcTime: 24 * 60 * 60 * 1000,
      retry: 2,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      refetchOnReconnect: true,
      networkMode: 'offlineFirst',
    },
  },
});
