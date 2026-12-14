import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { ApiError } from './api'

export function makeQueryClient(): QueryClient {
  // an expired session anywhere sends us back to the login screen
  const expired = (e: Error) => { if (e instanceof ApiError && e.status === 401) void qc.invalidateQueries({ queryKey: ['me'] }) }
  // ...except from the session check itself, which would re-run it forever
  const fromQuery = (e: Error, q: { queryKey: readonly unknown[] }) => { if (q.queryKey[0] !== 'me') expired(e) }
  const qc: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: fromQuery }),
    mutationCache: new MutationCache({ onError: expired }),
    defaultOptions: { queries: { retry: 1, staleTime: 10_000 } },
  })
  return qc
}
