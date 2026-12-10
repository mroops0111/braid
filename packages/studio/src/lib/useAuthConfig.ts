import type { UseQueryResult } from '@tanstack/react-query'
import type { AuthConfig } from './api'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'

/**
 * How long boot waits for the server to answer before calling it unreachable.
 *
 * A request can hang rather than fail, such as when the browser's connections to that host are all held open,
 * and without a limit the boot screen would wait on it forever.
 */
const AUTH_CONFIG_TIMEOUT_MS = 8_000

/**
 * Retries before the gate calls the server unreachable, backing off 1, 2, 4 and 8 seconds.
 * A desktop server is spawned at launch and listens a moment later, so a cold start refuses the first requests.
 * Only a refused connection is retried. A request that hung for the whole timeout is not, or a stalled server would keep boot waiting close to a minute.
 */
const AUTH_CONFIG_RETRIES = 4

/** A signal that aborts after `ms`, built by hand since `AbortSignal.timeout` needs Safari 16, which an older macOS WebView lacks. */
function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

/**
 * The active server's auth mode.
 *
 * Shared by the gate and the identity picker, on one query key,
 * so the two never disagree about whether this server has sessions at all.
 * A local-trust server answers `requiresAuth: false`, which means there is no session to hold and none to leave.
 */
export function useAuthConfig(): AuthConfig | undefined {
  return useAuthConfigQuery().data
}

/** The same query with its error state, for the gate that must tell a slow boot from a server that is not there. */
export function useAuthConfigQuery(): UseQueryResult<AuthConfig> {
  return useQuery({
    queryKey: ['auth', 'config'],
    queryFn: () => api.authConfig(timeoutSignal(AUTH_CONFIG_TIMEOUT_MS)),
    staleTime: 5 * 60 * 1000,
    retry: (failures, error) => !(error instanceof DOMException && error.name === 'AbortError') && failures < AUTH_CONFIG_RETRIES,
    retryDelay: attempt => 1000 * 2 ** attempt,
  })
}
