import type { ReactNode } from 'react'
import { Fragment } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface ListRowProps {
  active: boolean
  onClick: () => void
  /**
   * `sidebar`: dense rounded row with sidebar-* tokens, for navigation.
   * `content`: full-width bordered row with accent hover, for primary content lists like Skills or Proposals.
   */
  variant?: 'sidebar' | 'content'
  className?: string
  /** Forwarded to the native `title` attribute. */
  title?: string | undefined
  /** A real tooltip for an icon-only row, which keyboard focus reaches as well as hover. Replaces `title`. */
  tooltip?: string
  /**
   * Optional left-edge identity stripe.
   * Used by the multi-server sidebar to mark a workspace's remote.
   * Sits inside the row's `<li>` alongside the active indicator,
   * so server identity stays visible even when the row is not selected.
   */
  stripeClassName?: string
  stripeDim?: boolean
  /**
   * A control at the row's trailing edge, beside the click target not inside it,
   * since a button cannot be a descendant of a button.
   * The row reserves its width whether or not it is showing, so a title does not reflow when a pointer arrives.
   */
  trailing?: ReactNode
  /**
   * `end`: the control sits at the row's top right, the row padding its title clear of it.
   * `foot`: the controls run along the row's last line, which the row's own content keeps clear,
   * for a row whose trailing controls are a set, such as the forms a document is written in.
   */
  trailingPlacement?: 'end' | 'foot'
  children: ReactNode
}

/**
 * Standard list-row pattern.
 * In the sidebar the active row is a reversed plate, like a station sign.
 * In content lists it is a plate boxed in ink, the "you are here" of a list, with no stripe down one side.
 * Used by every selectable list in Studio,
 * so the visual language stays consistent, across hover transition, active bg, and bar position.
 */
export function ListRow({ active, onClick, variant = 'content', className, title, tooltip, stripeClassName, stripeDim, trailing, trailingPlacement = 'end', children }: ListRowProps) {
  const foot = trailingPlacement === 'foot'
  const tokens = variant === 'sidebar'
    ? {
        bar: 'inset-y-1',
        button: cn(
          'group flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors duration-150',
          'font-semibold text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
          active && 'bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary hover:text-sidebar-primary-foreground',
          trailing && !foot && 'pr-8',
        ),
        trailing: 'right-2.5 top-2',
      }
    : {
        bar: 'inset-y-2',
        button: cn(
          'flex w-full border-b border-border px-4 py-3 text-left transition-colors duration-150 hover:bg-accent',
          active && 'bg-card shadow-[inset_0_0_0_1.5px_var(--rule)] hover:bg-card',
        ),
        trailing: 'right-4 top-3',
      }
  // The group is the row rather than the click target,
  // so a trailing control outside that target still knows the pointer is here.
  return (
    <li className="group/row relative">
      {stripeClassName && (
        <span
          className={cn(
            'absolute left-0 w-[2px] rounded-r-full',
            tokens.bar,
            stripeClassName,
            stripeDim ? 'opacity-40' : 'opacity-90',
          )}
          aria-hidden
        />
      )}
      {tooltip
        ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" data-slot="list-row" data-trailing={(trailing && !foot && variant === 'content') || undefined} aria-current={active || undefined} aria-label={tooltip} onClick={onClick} className={cn(tokens.button, className)}>
                  {children}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{tooltip}</TooltipContent>
            </Tooltip>
          )
        : (
            <button type="button" data-slot="list-row" data-trailing={(trailing && !foot && variant === 'content') || undefined} aria-current={active || undefined} onClick={onClick} title={title} className={cn(tokens.button, className)}>
              {children}
            </button>
          )}
      {trailing && (
        <div
          className={cn(
            'absolute flex',
            foot
              // The strip passes the pointer through between its controls, so the gaps still open the row.
              ? cn('pointer-events-none flex-wrap items-center gap-1 *:pointer-events-auto', variant === 'sidebar' ? 'inset-x-2.5 bottom-2' : 'inset-x-4 bottom-3')
              : cn('items-start', tokens.trailing),
          )}
        >
          {trailing}
        </div>
      )}
    </li>
  )
}

/**
 * A row's title, clamped to two lines.
 *
 * The clamp sits on a block child rather than on the flex item itself.
 * A flex item's display is blockified, so `-webkit-box` silently becomes `flow-root`, the clamp stops working,
 * and the box still cuts the last line in half.
 * Every list here puts its rows in a flex container, so every one had it.
 *
 * Body size, since the title is what a reader scans a queue by, and the muted line beneath carries the small type.
 * Two lines rather than each list choosing, because rows of wildly different heights stop three queues reading as one.
 */
export function ListRowTitle({ className, children }: { className?: string, children: ReactNode }) {
  return (
    // Only the title steers clear of a row's trailing control, so the line beneath still reaches the right edge with every other row's.
    <div className="min-w-0 flex-1 [[data-trailing]_&]:pr-7">
      <p className={cn('line-clamp-2 break-words text-sm leading-normal text-foreground', className)}>
        {children}
      </p>
    </div>
  )
}

/**
 * The line under a row's title: what it is about on the left, joined by a middle dot, and when at the right edge.
 *
 * Every queue reads title first and facts second, so a reader crossing from Ask to Inbox meets one row, not two.
 * Parts that are absent are skipped, so no dot is left dangling.
 */
export function ListRowMeta({ parts, at, className }: {
  parts: readonly ReactNode[]
  /** When, set at the line's right edge, so down a list the times form one column to scan, as a mail inbox's do. */
  at?: ReactNode
  className?: string
}) {
  const shown = parts.filter(part => part !== null && part !== undefined && part !== false && part !== '')
  if (shown.length === 0 && !at)
    return null
  return (
    <div className={cn('flex w-full min-w-0 items-center gap-1.5 text-2xs text-muted-foreground', className)}>
      {shown.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden className="shrink-0">·</span>}
          {part}
        </Fragment>
      ))}
      {at && <span className="ml-auto shrink-0 pl-2 tabular-nums">{at}</span>}
    </div>
  )
}
