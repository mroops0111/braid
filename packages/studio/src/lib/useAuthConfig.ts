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
    queryFn: () => api.authConfig(AbortSignal.timeout(AUTH_CONFIG_TIMEOUT_MS)),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })
}
