import type { WorkspaceEvent } from '@braidhq/schema'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { queryKeys } from './queries'
import { subscribeWorkspaceEvents } from './workspaceEventChannel'

/**
 * Subscribe to `/workspaces/:id/events` and invalidate matching react-query caches in real time.
 * Mounts once per selected workspace and is reactively teardown when the workspace changes (or the component unmounts),
 * and it rides the tab's one shared stream for that workspace, see `workspaceEventChannel`.
 *
 * Strategy: the SSE itself only delivers signals (one identifier each).
 * For every signal we re-fetch the relevant list / snapshot endpoint via the existing react-query keys,
 * the freshly-fetched value is what downstream UI consumes.
 * No state lives in this hook.
 */
export function useWorkspaceEvents(workspaceId: string | null): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!workspaceId)
      return
    const handlers: Record<string, () => void> = {}

    // The board reads runs, proposals, clarifications, the graph, and the observation store at once,
    // so every signal that moves one of those moves a card.
    // Invalidating it alongside each of them keeps the columns live, without the board polling for itself.
    const invalidateCoverage = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.coverage(workspaceId) })
    }
    const invalidateRuns = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.runs(workspaceId) })
      invalidateCoverage()
    }
    const invalidateProposals = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.proposals(workspaceId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) })
      invalidateCoverage()
    }
    const invalidateClarification = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.clarifications(workspaceId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) })
      invalidateCoverage()
    }
    const invalidateGraph = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.modelSnapshot(workspaceId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.nodes(workspaceId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.edges(workspaceId) })
      // Pre-validation results depend on the current graph.
      // Re-fetch after any mutation, so the Proposals tab can't show stale "no issues" after a change.
      queryClient.invalidateQueries({ queryKey: queryKeys.proposals(workspaceId) })
      // The unit network is read off the graph, so it moves with it.
      queryClient.invalidateQueries({ queryKey: queryKeys.unitNetwork(workspaceId) })
      invalidateCoverage()
    }
    const invalidateWorkspace = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDetail(workspaceId) })
    }

    // run.completed implies the graph may have changed.
    // The skill may have applied operations via the proposal flow,
    // so be liberal and invalidate runs, proposals, and graph.
    handlers['run.started'] = invalidateRuns
    handlers['run.completed'] = () => {
      invalidateRuns()
      invalidateProposals()
      invalidateGraph()
    }
    handlers['proposal.created'] = invalidateProposals
    handlers['proposal.applied'] = () => {
      invalidateProposals()
      invalidateGraph()
    }
    handlers['proposal.rejected'] = invalidateProposals
    handlers['proposal.updated'] = invalidateProposals
    handlers['clarification.created'] = invalidateClarification
    // `clarification.answered` is only a status update, no graph change yet.
    // ddd:clarify later wraps it into a Proposal the user reviews.
    // Applying that Proposal changes the graph, not this event.
    handlers['clarification.answered'] = invalidateClarification
    handlers['clarification.applied'] = () => {
      invalidateClarification()
      invalidateGraph()
    }
    handlers['clarification.skipped'] = invalidateClarification
    handlers['source.synced'] = () => {
      invalidateWorkspace()
      // A sync can add units, and the links one unit's text makes to another.
      queryClient.invalidateQueries({ queryKey: queryKeys.unitNetwork(workspaceId) })
    }
    handlers['history.committed'] = () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.history(workspaceId) })
    }
    // Restore moved the working tree and the storage backend. Every workspace-scoped query is potentially stale.
    handlers['workspace.restored'] = () => {
      queryClient.invalidateQueries({ queryKey: ['workspaces', workspaceId], exact: false })
    }
    const invalidateBatch = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.batch(workspaceId) })
    }
    handlers['batch.started'] = invalidateBatch
    handlers['batch.unit.started'] = invalidateBatch
    handlers['batch.unit.completed'] = () => {
      invalidateBatch()
      invalidateProposals()
      invalidateClarification()
      invalidateGraph()
    }
    handlers['batch.unit.failed'] = invalidateBatch
    handlers['batch.completed'] = invalidateBatch
    handlers['batch.stopped'] = invalidateBatch
    handlers['batch.failed'] = invalidateBatch
    handlers['batch.checkpoint.started'] = invalidateBatch
    handlers['batch.checkpoint.completed'] = () => {
      // Model run cross-links nodes and runs validators, the graph can shift.
      invalidateBatch()
      invalidateProposals()
      invalidateGraph()
    }
    handlers['batch.checkpoint.failed'] = invalidateBatch

    const invalidateReactorCycles = (): void => {
      queryClient.invalidateQueries({ queryKey: queryKeys.reactorCycles(workspaceId) })
    }
    const invalidateCycleFinished = (): void => {
      // Per-option badges (processed / stale) live behind the diff endpoint.
      // Refresh them when the reactor finishes a cycle, so the dropdown's freshness chips reflect the new ledger.
      queryClient.invalidateQueries({ queryKey: ['source-unit-diff', workspaceId], exact: false })
      invalidateCoverage()
      // Reactor writes Proposals through the per-unit skill it dispatches.
      invalidateProposals()
      invalidateGraph()
      invalidateReactorCycles()
    }
    // Every reactor.* event mutates the cycle record. The Activity page is live, so invalidate on every signal.
    handlers['reactor.dispatched'] = invalidateReactorCycles
    handlers['reactor.unit.started'] = invalidateReactorCycles
    handlers['reactor.unit.completed'] = invalidateReactorCycles
    handlers['reactor.checkpoint.started'] = invalidateReactorCycles
    handlers['reactor.checkpoint.completed'] = invalidateReactorCycles
    handlers['reactor.completed'] = invalidateCycleFinished
    handlers['reactor.throttled'] = invalidateReactorCycles

    return subscribeWorkspaceEvents(workspaceId, handlers)
  }, [workspaceId, queryClient])
}

export type { WorkspaceEvent }
