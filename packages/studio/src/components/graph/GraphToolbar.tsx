import { Focus, LayoutGrid, MapIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type GraphView = 'map' | 'table'

export function ViewToggle({ view, onChange }: { view: GraphView, onChange: (view: GraphView) => void }) {
  const { t } = useTranslation()
  return (
    <div
      role="tablist"
      aria-label={t('graph.toolbar.graphView')}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border bg-card p-0.5 shadow-sm"
    >
      <ToggleButton
        active={view === 'map'}
        onClick={() => onChange('map')}
        ariaLabel={t('graph.toolbar.mapViewButton')}
      >
        <MapIcon className="size-3.5" />
      </ToggleButton>
      <ToggleButton
        active={view === 'table'}
        onClick={() => onChange('table')}
        ariaLabel={t('graph.toolbar.tableViewButton')}
      >
        <LayoutGrid className="size-3.5" />
      </ToggleButton>
    </div>
  )
}

function ToggleButton({ active, onClick, ariaLabel, children }: {
  active: boolean
  onClick: () => void
  ariaLabel: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      aria-label={ariaLabel}
      onClick={onClick}
      className={cn(
        'flex size-8 items-center justify-center rounded-sm transition-colors duration-150',
        active
          ? 'bg-accent text-foreground'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
      )}
    >
      {children}
    </button>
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
