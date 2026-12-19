import { Files, Focus, MapIcon, Table2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type GraphView = 'map' | 'table' | 'units'

/** The view to show a node or an edge in, the map in place of Units, which draws neither. */
export function viewShowingItems(view: GraphView): GraphView {
  return view === 'units' ? 'map' : view
}

const VIEWS: ReadonlyArray<{ view: GraphView, icon: typeof MapIcon }> = [
  { view: 'map', icon: MapIcon },
  { view: 'table', icon: Table2 },
  { view: 'units', icon: Files },
]

/**
 * The graph's three readings, each named in words beside its icon,
 * since three icons alone left the reader guessing which one was which.
 */
export function ViewToggle({ view, onChange }: { view: GraphView, onChange: (view: GraphView) => void }) {
  const { t } = useTranslation()
  return (
    <div
      role="tablist"
      aria-label={t('graph.toolbar.graphView')}
      className="flex items-center gap-0.5 rounded-md border border-border p-0.5"
    >
      {VIEWS.map(({ view: each, icon: Icon }) => (
        <button
          key={each}
          type="button"
          role="tab"
          aria-selected={view === each}
          onClick={() => onChange(each)}
          className={cn(
            'flex h-8 items-center gap-1.5 rounded-sm px-2 text-xs font-medium transition-colors duration-150',
            view === each
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
          )}
        >
          <Icon className="size-3.5 shrink-0" />
          {t(`graph.toolbar.view.${each}`)}
        </button>
      ))}
    </div>
  )
}

/**
 * Shows only the selected node's neighbourhood, hiding the rest of the table, as the table always offered.
 * Off, every row stays and the unrelated ones are quieted.
 */
export function FocusToggle({ active, disabled, onChange }: {
  active: boolean
  disabled: boolean
  onChange: (next: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => onChange(!active)}
          disabled={disabled}
          aria-pressed={active}
          className={cn(
            // One line at every width, and only the icon below md, so the header keeps room for the workspace name.
            'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors pointer-coarse:h-9 max-md:px-2',
            'disabled:cursor-not-allowed disabled:opacity-50',
            active
              ? 'border-rule bg-accent text-foreground'
              : 'border-border bg-card text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground',
          )}
        >
          <Focus className="size-3.5" />
          <span className="max-md:sr-only">{t('graph.toolbar.focusButton')}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>
        {disabled ? t('graph.toolbar.focusNeedsSelection') : active ? t('graph.toolbar.showFullGraphTooltip') : t('graph.toolbar.focusNeighbourhoodTooltip')}
      </TooltipContent>
    </Tooltip>
  )
}
