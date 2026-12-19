import type { ReactNode } from 'react'
import { Maximize, Minus, Plus, Shapes } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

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

/** A node type's colour as the legend draws it, a short rounded bar. */
export function TypeMark({ color, className }: { color: string, className?: string }) {
  return <i aria-hidden className={cn('h-[5px] w-3 shrink-0 rounded-full', className)} style={{ background: color }} />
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
