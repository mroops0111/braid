import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * The one band a surface puts above a column.
 *
 * A reader moves between Ask, the Inbox and History, without changing what they are doing,
 * which is picking one thing out of a queue and then reading it.
 * Built per page, the band became a 44px bar on one surface, a taller strip of tabs on another,
 * and nothing at all on a third, so both the list and the record beside it started at a different height.
 *
 * One height, and the two columns share it, which is the part that makes them line up rather than merely resemble.
 * Stacking a title over a row of filters would break that again, so whatever a surface has goes in this one row.
 * A name and what can be done to the queue, or which part of it is shown, or which reading of a record is open.
 */
export function SurfaceBand({ title, className, trailing, children }: {
  /** What this column is, in the small caps every heading in the chrome takes. */
  title?: string
  className?: string
  /**
   * What sits hard against the far edge, whatever else the band holds.
   *
   * Its own slot rather than the last of the children,
   * because pushing it over with `justify-between` only works, when something else is there to be pushed away from.
   * A band carrying nothing but filters has one child,
   * and the control meant for the far edge quietly settled next to them.
   */
  trailing?: ReactNode
  /** Filters, view tabs, or anything else the reader can act on from here. */
  children?: ReactNode
}) {
  return (
    <div className={cn('flex h-11 shrink-0 items-center gap-2 border-b border-border px-3', className)}>
      {title && (
        <span className="truncate text-xs font-medium text-muted-foreground">
          {title}
        </span>
      )}
      {/* The middle slot scrolls sideways rather than run under the trailing controls when its labels outgrow the band. */}
      {children && <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">{children}</div>}
      {trailing && <div className="ml-auto flex shrink-0 items-center gap-0.5">{trailing}</div>}
    </div>
  )
}
