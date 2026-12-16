import type { ComponentType, ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export type TopBannerTone = 'reactor' | 'run' | 'batch' | 'warning'

interface TopBannerProps {
  /** Colour palette. Each tone matches one of the three live surfaces. */
  tone: TopBannerTone
  /** Bold prefix label, e.g. "Reactor", "Batch", or `/ddd:extract`. */
  label: string
  /** Description text rendered next to the label in `text-muted-foreground`. */
  detail: ReactNode
  /** Optional icon override, defaults to a spinner suited to the tone. */
  icon?: ComponentType<{ className?: string }>
  /** Opt out of the spin animation for non-spinning icons (e.g. CheckCircle2). Defaults true. */
  spin?: boolean
  /** Right-aligned action slot, e.g. Cancel button or link. */
  actions?: ReactNode
}

/**
 * Single source of truth for the top-of-app status banner.
 * The Reactor, Batch, and InFlightRun banners all funnel through this,
 * so the three never disagree on height, padding, or typography, when they stack during a busy session.
 */
export function TopBanner({ tone, label, detail, icon: Icon, spin = true, actions }: TopBannerProps): ReactNode {
  const ResolvedIcon = Icon ?? Loader2
  return (
    <div
      className={cn(
        // Fixed height (h-9 = 36px), so the Reactor, Batch, and Run banners stack identically,
        // even when one carries an `h-6` Button in `actions`, and another a plain text link.
        // py is removed in favour of an explicit height, so the container never shrinks.
        // At least 36px, growing to two lines on a compact window rather than crushing the label.
        'flex min-h-9 items-center gap-x-3 gap-y-1 border-b px-4 py-1 text-xs max-md:flex-wrap',
        tone === 'reactor' && 'border-success-border bg-success-muted',
        tone === 'run' && 'border-primary/30 bg-primary/5',
        tone === 'batch' && 'border-info-border bg-info-muted',
        // A source that needs a person, which is not a conflict, so it stays off signal yellow.
        tone === 'warning' && 'border-attention-border bg-attention-muted',
      )}
    >
      <ResolvedIcon
        className={cn(
          'size-3.5 shrink-0',
          spin && (tone === 'reactor' || tone === 'run' || tone === 'batch') && 'animate-spin',
          tone === 'reactor' && 'text-success-ink',
          tone === 'run' && 'text-primary',
          tone === 'batch' && 'text-info-ink',
          tone === 'warning' && 'text-attention-ink',
        )}
      />
      <span className="shrink-0 whitespace-nowrap font-medium text-foreground">{label}</span>
      <span className="line-clamp-2 min-w-0 text-muted-foreground max-md:order-last max-md:basis-full max-md:line-clamp-4">{detail}</span>
      {actions && <div className="ml-auto">{actions}</div>}
    </div>
  )
}
