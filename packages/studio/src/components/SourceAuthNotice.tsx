import type { ReactNode } from 'react'
import type { SourceConnectionSummary } from '@/lib/api'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '@/lib/api'

// Short brand names for the source type tag. Proper nouns, not translated.
// The wizard's loaderKindLabel is unfit here,
// its "GitHub (issues)" already carries parentheses and would nest in the tag.
const SOURCE_TYPE_LABEL: Record<string, string> = { gdrive: 'Google Drive', github: 'GitHub' }

/**
 * Every OAuth source that cannot sync until a person connects it, whether its token lapsed or it was never linked.
 * Shared with the sync notice, so a source waiting on a connection is not also counted as failing to sync.
 */
/** Every source that connects through an account, as the server lists them, connected or not. */
export function useSourceConnections(workspaceId: string | null): SourceConnectionSummary[] {
  const { data } = useQuery({
    queryKey: ['source-connections', workspaceId],
    queryFn: () => api.listSourceConnections(workspaceId!),
    enabled: !!workspaceId,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
  return data?.connections ?? []
}

export function useUnconnectedSources(workspaceId: string | null): SourceConnectionSummary[] {
  return useSourceConnections(workspaceId).filter(connection => connection.needsAuth || !connection.connected)
}

/**
 * The sentence for any OAuth source that cannot sync, or null when every source is connected,
 * so a broken or unlinked connection surfaces without opening settings.
 * Covers both a stale token and a source that was never connected, since either way the user must connect it.
 * Polls the summary, a token dies on a background refresh with no event.
 */
export function useSourceAuthNotice(workspaceId: string | null): ReactNode {
  const { t } = useTranslation()
  const unusable = useUnconnectedSources(workspaceId)
  if (!workspaceId || unusable.length === 0)
    return null

  const only = unusable[0]!
  const detail = unusable.length === 1
    ? (
        <>
          <span className="text-foreground">{only.name}</span>
          {' '}
          <span className="text-muted-foreground">{`(${SOURCE_TYPE_LABEL[only.kind] ?? only.kind})`}</span>
          {' '}
          {only.needsAuth ? t('review.sourceStatus.expiredOne') : t('review.sourceStatus.notConnectedOne')}
        </>
      )
    : t('review.sourceStatus.notConnectedMany', { count: unusable.length })

  return detail
}
