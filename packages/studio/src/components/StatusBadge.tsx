import { cn } from '@/lib/utils'

type Family = 'neutral' | 'success' | 'info' | 'attention' | 'danger' | 'signal'

const FAMILY_STYLES: Record<Family, { badge: string, dot: string }> = {
  neutral: { badge: 'bg-muted text-muted-foreground border-border', dot: 'bg-muted-foreground/40' },
  success: { badge: 'bg-success-muted text-success-ink border-success-border', dot: 'bg-success' },
  info: { badge: 'bg-info-muted text-info-ink border-info-border', dot: 'bg-info' },
  attention: { badge: 'bg-attention-muted text-attention-ink border-attention-border', dot: 'bg-attention' },
  danger: { badge: 'bg-danger-muted text-danger-ink border-danger-border', dot: 'bg-danger' },
  // Signal yellow is the map's mark for a conflict, so only a conflict wears it here.
  signal: { badge: 'bg-signal-muted text-foreground border-signal-border', dot: 'bg-signal' },
}

/**
 * Every status Studio shows, sorted into the few families a reader has to learn.
 * Registered in one table, so a dot and a badge for the same status can never come to disagree.
 */
const STATUS_FAMILY: Record<string, Family> = {
  draft: 'neutral',
  deprecated: 'neutral',
  unverifiable: 'neutral',
  uncovered: 'neutral',
  // A newer proposal from the same document took its place, which is neither a decision nor a failure.
  superseded: 'neutral',
  completed: 'success',
  applied: 'success',
  consistent: 'success',
  covered: 'success',
  // Connection and service health, so a server, an endpoint, and a source read alike.
  connected: 'success',
  serving: 'success',
  needsAuth: 'attention',
  notSignedIn: 'attention',
  unreachable: 'danger',
  pending: 'info',
  running: 'info',
  info: 'info',
  // Waiting on a person, which is a different ask from a disagreement between sources.
  unclear: 'attention',
  awaitingDecision: 'attention',
  sourceChanged: 'attention',
  // A proposal check that wants a second look. It is not drift, so it stays off the signal colour reserved for that.
  validationWarning: 'attention',
  rejected: 'danger',
  failed: 'danger',
  error: 'danger',
  // Finding conflicts, drift severities, and units carrying drift wear the map's mark for recorded doubt.
  conflict: 'signal',
  drifted: 'signal',
  warning: 'signal',
}

const STATUS_STYLES: Record<string, { badge: string, dot: string }> = Object.fromEntries(
  Object.entries(STATUS_FAMILY).map(([status, family]) => [status, FAMILY_STYLES[family]]),
)

const NEUTRAL = { badge: 'bg-muted text-muted-foreground border-border', dot: 'bg-muted-foreground/40' }

/**
 * The tint a status carries, for the places that need the colour without the badge around it.
 * Read from the one record, so a dot and a badge for the same status can never come to disagree.
 */
export function statusTone(status: string): string {
  return (STATUS_STYLES[status] ?? NEUTRAL).badge
}

/** The solid mark, for a heading that names a status rather than carrying one. */
export function statusDot(status: string): string {
  return (STATUS_STYLES[status] ?? NEUTRAL).dot
}

/** `label` is the status in the reader's language. A raw status id is never shown, as DESIGN.md's copy rules say. */
export function StatusBadge({ status, label, className }: { status: string, label: string, className?: string }) {
  const style = statusTone(status)
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-1.5 py-0.5 text-2xs font-medium',
        style,
        className,
      )}
    >
      {label}
    </span>
  )
}
