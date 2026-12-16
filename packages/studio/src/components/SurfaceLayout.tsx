import type { ReactNode } from 'react'
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMPACT_QUERY, NARROW_QUERY, useMediaQuery } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

/**
 * The one control that puts a column away and brings it back.
 *
 * One glyph pair, one size, one hit area, wherever a surface offers it.
 * Built per place, it had become a ghost button here and a chip there,
 * so a reader crossing between surfaces could not tell it was one control.
 *
 * `floating` is the single exception, for a control with no band to sit in.
 * Laid over a canvas it needs a ground of its own, or it disappears into whatever is drawn behind it,
 * which is a legibility problem rather than a second opinion about looks.
 */
export function PanelToggle({ open, label, onToggle, floating = false, className }: {
  open: boolean
  label: string
  onToggle: () => void
  floating?: boolean
  className?: string
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      className={cn('text-foreground [&_svg]:size-3.5', floating && 'border border-border bg-card shadow-sm hover:bg-accent', className)}
      title={label}
      aria-label={label}
      onClick={onToggle}
    >
      {open ? <PanelLeftClose /> : <PanelLeftOpen />}
    </Button>
  )
}

/**
 * Shared master-detail frame for workspace surfaces.
 *
 * The list-column width and the detail region live here once,
 * so every surface reads as the same product instead of drifting per page.
 * Sized as a flex-1 child, so it fills a `flex h-full flex-col` page root,
 * below any PageActions header the page mounts.
 *
 * Collapsing belongs here too.
 * Written per page it existed on exactly one surface,
 * which taught a reader an affordance that then went missing elsewhere.
 */
export function SurfaceLayout({ list, listClassName, collapse, revealKey, children }: {
  /** Changing this opens the list where it is laid over the surface, for a page that needs the reader to pick from it. */
  revealKey?: unknown
  list: ReactNode
  listClassName?: string
  /**
   * Offered only when the page can do without its list.
   *
   * `collapsed` is the page's state rather than this component's,
   * since a surface landing with the list already put away, has to say so before anything renders.
   */
  collapse?: {
    readonly collapsed: boolean
    readonly onToggle: (next: boolean) => void
    /** What the reopen control says it will bring back. */
    readonly showLabel: string
  }
  children: ReactNode
}) {
  const compact = useMediaQuery(COMPACT_QUERY)
  const narrow = useMediaQuery(NARROW_QUERY)
  // Below `lg` the list lays over the surface on demand rather than taking a column from it.
  if (compact || narrow)
    return <StackedLayout list={list} collapse={collapse} revealKey={revealKey} compact={compact}>{children}</StackedLayout>

  if (collapse?.collapsed) {
    return (
      // No narrow column left behind.
      // A 36px strip bordered down its full height reads as a column,
      // one that happens to be empty, and the one thing in it is a button.
      // The reader gets a gutter the control sits in instead,
      // which is what the graph has always done beside its canvas.
      <div className="relative flex min-h-0 flex-1">
        <div className="absolute left-1.5 top-2 z-10">
          <PanelToggle open={false} label={collapse.showLabel} onToggle={() => collapse.onToggle(false)} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden pl-9">
          {children}
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside className={cn('flex w-60 shrink-0 flex-col border-r border-border lg:w-72', listClassName)}>
        {list}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </div>
  )
}

/**
 * The list and the surface stacked, for a compact window where side by side would leave neither readable.
 *
 * The surface comes first, since that is what the reader opened the page for, and the list lays over it on demand.
 * Picking a row is a trip to that item, so the list puts itself away behind the reader.
 */
function StackedLayout({ list, collapse, revealKey, compact, children }: {
  list: ReactNode
  collapse: { readonly showLabel: string } | undefined
  revealKey: unknown
  /** Full width on a compact window, a side sheet with an ink edge on a narrow one. */
  compact: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [listShown, setListShown] = useState(false)
  // A page asks for the list by changing `revealKey`, as History does when the reader starts picking a commit to compare.
  const [seenKey, setSeenKey] = useState(revealKey)
  if (revealKey !== seenKey) {
    setSeenKey(revealKey)
    if (revealKey !== undefined)
      setListShown(true)
  }
  const label = collapse?.showLabel ?? t('common.showList')
  const openerRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  // Focus follows the list in and back out, and Esc puts it away, as any sheet laid over the page does.
  useEffect(() => {
    if (!listShown)
      return
    sheetRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape')
        return
      event.preventDefault()
      setListShown(false)
      openerRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [listShown])
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center border-b border-border px-2 py-1">
        {/* The panel glyph the wide layout's list toggle uses, so one control looks the same at every width,
            and it is not a second menu icon beside the header's drawer button. */}
        <Button ref={openerRef} variant="ghost" size="sm" aria-expanded={listShown} onClick={() => setListShown(true)}>
          <PanelLeftOpen />
          {label}
        </Button>
      </div>
      {/* Beside a side sheet the surface stays visible, so a click on it puts the list away. */}
      {listShown && !compact && <div aria-hidden className="absolute inset-0 z-20 bg-foreground/10" onClick={() => setListShown(false)} />}
      {listShown && (
        <div
          ref={sheetRef}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          className={cn(
            'absolute inset-y-0 left-0 z-30 flex flex-col bg-background outline-none',
            compact ? 'right-0' : 'w-80 border-r-[3px] border-rule shadow-sheet-left',
          )}
          // Bubble phase and a frame later, so the row's own click has selected the item before the list unmounts.
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('[data-slot="list-row"], [data-list-pick]'))
              requestAnimationFrame(() => setListShown(false))
          }}
        >
          <div className="flex shrink-0 items-center justify-end border-b border-border px-2 py-1">
            <Button variant="ghost" size="sm" onClick={() => setListShown(false)}>
              <X />
              {t('common.close')}
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{list}</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </div>
  )
}

/** The control as a band's trailing action, where a list is open to be put away. */
export function CollapseListButton({ label, onCollapse }: { label: string, onCollapse: () => void }) {
  // Below `lg` the list is a sheet with its own close, so a second control putting it away would be a duplicate.
  const narrow = useMediaQuery(NARROW_QUERY)
  if (narrow)
    return null
  return <PanelToggle open label={label} onToggle={onCollapse} />
}
