import type { ReactNode } from 'react'
import { Maximize, Minus, Plus, Shapes } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { TypeMark } from '../NodeTypeBadge'

/**
 * The band above a map, holding where the reader is, its counts, its legend and its tools, on one line where they fit.
 */
export const MAP_TOOLBAR_CLASS = 'relative flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-card px-4 py-1.5'

/** Zoom in, zoom out and fit, stacked at a map's bottom left. */
export function ZoomControls({ zoomBy, fit, className }: {
  zoomBy: (factor: number) => void
  fit: () => void
  /** Where the column stands in its pane. */
  className: string
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('absolute flex flex-col overflow-hidden rounded-md border border-border bg-card shadow-sm', className)}>
      {[
        { label: t('graph.map.zoomIn'), icon: Plus, run: () => zoomBy(1.25) },
        { label: t('graph.map.zoomOut'), icon: Minus, run: () => zoomBy(0.8) },
        { label: t('graph.map.fit'), icon: Maximize, run: fit },
      ].map(control => (
        <button key={control.label} type="button" title={control.label} aria-label={control.label} onClick={() => control.run()} className="grid size-9 place-items-center border-b border-border text-muted-foreground last:border-b-0 hover:bg-accent hover:text-foreground">
          <control.icon className="size-3.5" />
        </button>
      ))}
    </div>
  )
}

/** Where on the map the reader stands, the overview alone or the overview and what is open in it. */
export function MapBreadcrumb({ label, current, onOverview, ...rest }: {
  label: string
  /** The name of what is open, or null on the overview. */
  current: string | null
  onOverview: () => void
} & React.HTMLAttributes<HTMLElement>) {
  const { t } = useTranslation()
  return (
    <nav {...rest} aria-label={label} className="flex min-w-0 max-w-full items-center gap-1.5 text-sm font-semibold">
      {current !== null
        ? (
            <>
              <button type="button" onClick={onOverview} className="min-h-9 shrink-0 text-muted-foreground hover:text-foreground hover:underline">{t('graph.map.overview')}</button>
              <span className="text-muted-foreground">/</span>
              <span className="min-w-0 truncate">{current}</span>
            </>
          )
        : <span className="flex min-h-9 items-center">{t('graph.map.overview')}</span>}
    </nav>
  )
}

/** The arrowhead a map's lines end in, turned round where a line starts with one too. */
export function MapArrowMarker({ id, size = 4 }: { id: string, size?: number }) {
  return (
    <marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth={size} markerHeight={size} orient="auto-start-reverse">
      <path d="M0 0L10 5L0 10z" className="fill-muted-foreground" />
    </marker>
  )
}

/** How far the reader may zoom out and in. The overview of a large model needs further out than a slice does. */
export const ZOOM_EXTENT: readonly [number, number] = [0.15, 2.5]

/** Fitting a slice never shrinks text below this, a slice wider than the pane scrolls instead. */
export const MIN_FIT_ZOOM = 0.85

/**
 * The overview is a picture of the whole workspace, so it fits the pane further down than a slice does.
 * Its cards stay legible as shapes and counts, and a slice opens at a readable zoom.
 */
export const MIN_OVERVIEW_ZOOM = 0.4

/** The zoom controls' column at the pane's left edge, which a fit keeps clear of. */
export const CONTROLS_CLEARANCE = 64

/** One node type in the legend, as a plain key. */
export function LegendItem({ color, label }: { color: string, label: string }) {
  return (
    <span className="flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap py-0.5 pl-1.5 pr-2 text-xs font-medium">
      <TypeMark color={color} className="w-4" />
      {label}
    </span>
  )
}

/** One legend entry that hides or shows what it names, struck through while hidden, with a tooltip saying what a press does. */
export function LegendToggle({ off, onToggle, hint, children }: {
  off: boolean
  onToggle: () => void
  hint: string
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={!off}
          onClick={onToggle}
          className={cn('flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pl-1.5 pr-2 text-left text-xs font-medium hover:bg-accent', off && 'text-muted-foreground line-through')}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{hint}</TooltipContent>
    </Tooltip>
  )
}

/** The node types folded behind one button, for a toolbar with no room to set them out. */
export function LegendPopover({ label, open, onOpenChange, children }: {
  label: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Popover {...(open !== undefined ? { open } : {})} {...(onOpenChange ? { onOpenChange } : {})}>
      <PopoverTrigger asChild>
        <button type="button" className="flex h-9 shrink-0 items-center gap-1.5 rounded-sm border border-border px-2.5 text-xs font-medium hover:bg-accent">
          <Shapes className="size-3.5" />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-56 flex-col gap-0.5 p-1.5">
        {children}
      </PopoverContent>
    </Popover>
  )
}
