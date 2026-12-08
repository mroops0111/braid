import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '@/lib/api'
import { useUnconnectedSources } from './SourceAuthNotice'

// A single miss is usually a blip the next pass clears, so hold the banner until a source keeps failing,
// and stops recovering on its own.
const FAILURES_BEFORE_WARNING = 3

/** Sources whose refreshes keep failing for a reason other than never having been connected. */
export function useFailingSources(workspaceId: string | null) {
  const { data } = useQuery({
    queryKey: ['source-sync-states', workspaceId],
    queryFn: () => api.listSourceSyncStates(workspaceId!),
    enabled: !!workspaceId,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })

  // A source that is not connected fails for that reason alone, and the connection notice already asks for it.
  const unconnected = new Set(useUnconnectedSources(workspaceId).map(connection => connection.sourceId))
  const failing = (data?.states ?? []).filter(state => state.consecutiveFailures >= FAILURES_BEFORE_WARNING && !unconnected.has(state.sourceId))
  return failing
}

/**
 * The sentence for a source whose refreshes keep failing, or null when every source is refreshing.
 *
 * A mirror that stops updating is otherwise silent.
 * Runs keep working against the last good copy by design, so without this the graph quietly describes week-old code,
 * and nobody has a reason to look.
 *
 * Polls rather than listening, since a refresh fails in the background, with no event a client is subscribed to.
 */
export function useSourceSyncNotice(workspaceId: string | null): ReactNode {
  const { t } = useTranslation()
  const failing = useFailingSources(workspaceId)
  if (!workspaceId || failing.length === 0)
    return null

  const only = failing[0]!
  const detail = failing.length === 1
    ? (
        <>
          <span className="font-mono">{only.sourceId}</span>
          {' '}
          {t('review.banners.sourceSyncFailingOne')}
        </>
      )
    : t('review.banners.sourceSyncFailingMany', { count: failing.length })

  return detail
}
