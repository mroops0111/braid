import { useClarificationCount, usePendingProposalCount, useRuns } from '@/lib/queries'
import { cn } from '@/lib/utils'

function monogramLetters(id: string): string {
  const parts = id.split(/[-_\s.]+/).filter(Boolean)
  if (parts.length >= 2)
    return (parts[0]!.charAt(0) + parts[1]!.charAt(0)).toUpperCase()
  return id.slice(0, 2).toUpperCase()
}

interface WorkspaceSwatchProps {
  workspaceId: string
  size?: 'sm' | 'md'
  active?: boolean
  pendingDot?: boolean
}

export function WorkspaceSwatch({ workspaceId, size = 'md', active, pendingDot }: WorkspaceSwatchProps) {
  const letters = monogramLetters(workspaceId)
  const dims = size === 'md' ? 'size-7 text-2xs' : 'size-5 text-2xs'
  return (
    <div className={cn('relative shrink-0', size === 'md' ? 'size-7' : 'size-5')}>
      <div
        className={cn(
          // A white plate lettered in ink, like a station's name board, in either theme, as the Braid tile beside it is.
          // Fixed white and navy ink rather than the page's tokens, which flip to black in the dark theme.
          // Hue is the ontology's to spend on node types, so a workspace is told apart by its letters alone.
          'flex h-full w-full items-center justify-center rounded-md bg-white font-semibold text-sidebar shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]',
          dims,
          active && 'ring-2 ring-sidebar-primary ring-offset-1 ring-offset-sidebar',
        )}
      >
        {letters}
      </div>
      {pendingDot && (
        <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-sidebar-primary ring-2 ring-sidebar" />
      )}
    </div>
  )
}

/**
 * Variant that drives `pendingDot` from the workspace's queue counts,
 * so the collapsed sidebar can hint "something needs attention",
 * without rendering the numeric badges that only fit when expanded.
 */
export function WorkspaceSwatchWithPending({ workspaceId, size = 'md', active = false }: {
  workspaceId: string
  size?: 'sm' | 'md'
  active?: boolean
}) {
  const { data: pendingProposals = 0 } = usePendingProposalCount(workspaceId)
  const { data: pendingClarification = 0 } = useClarificationCount(workspaceId, 'pending')
  const { data: runs } = useRuns(workspaceId)
  const hasPending
    = pendingProposals > 0
      || pendingClarification > 0
      || (runs?.items.some(r => !r.completedAt) ?? false)
  return <WorkspaceSwatch workspaceId={workspaceId} size={size} active={active} pendingDot={hasPending} />
}
