import type { EmbeddingCoverage } from '@braidhq/schema'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { queryKeys, useEmbeddingCoverage } from './queries'
import { subscribeWorkspaceEvents } from './workspaceEventChannel'

export interface EmbeddingProgress {
  /** A rebuild is under way, so semantic search sees less than the whole graph. */
  readonly rebuilding: boolean
  readonly done: number
  readonly total: number
  /** Set when the last rebuild ended badly, cleared when the next one starts. */
  readonly error: string | null
  readonly coverage: EmbeddingCoverage | undefined
}

const IDLE = { rebuilding: false, done: 0, total: 0, error: null }

/**
 * Follows a rebuild as it runs.
 *
 * It holds state, unlike `useWorkspaceEvents`, because progress is the one signal whose value is the message itself.
 * It still rides the tab's shared stream for the workspace rather than opening its own.
 */
export function useEmbeddingProgress(workspaceId: string | null): EmbeddingProgress {
  const queryClient = useQueryClient()
  const { data: coverage } = useEmbeddingCoverage(workspaceId ?? undefined)
  const [live, setLive] = useState<Omit<EmbeddingProgress, 'coverage'>>(IDLE)

  useEffect(() => {
    if (!workspaceId)
      return
    const invalidateCoverage = (): void => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.embeddingCoverage(workspaceId) })
    }

    const unsubscribe = subscribeWorkspaceEvents(workspaceId, {
      'embedding.started': (event) => {
        const { total } = JSON.parse(event.data) as { total: number }
        setLive({ rebuilding: true, done: 0, total, error: null })
      },
      'embedding.progress': (event) => {
        const { done, total } = JSON.parse(event.data) as { done: number, total: number }
        setLive({ rebuilding: true, done, total, error: null })
      },
      'embedding.completed': () => {
        setLive(IDLE)
        invalidateCoverage()
      },
      'embedding.failed': (event) => {
        const { message } = JSON.parse(event.data) as { message: string }
        setLive({ rebuilding: false, done: 0, total: 0, error: message })
        invalidateCoverage()
      },
    })

    return () => {
      unsubscribe()
      setLive(IDLE)
    }
  }, [workspaceId, queryClient])

  return { ...live, coverage }
}
