import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { SurfaceBand } from './SurfaceBand'

/**
 * The right-hand pane, wherever one thing is being read in full.
 *
 * A node and a source document are different subjects,
 * but a reader arrives at both the same way and expects the same shape,
 * being what it is, then its name, then its identifier, then sections.
 * Two panes built separately drifted into two headers, two paddings, and two heading styles,
 * so the chrome lives here and the subjects supply only their own content.
 */
export function DetailPanel({ badges, title, subtitle, actions, views, onClose, children }: {
  /** Type, status, and anything else that says what kind of thing this is. */
  badges?: ReactNode
  title: string
  /** The machine-facing identifier, set in mono beneath the name. */
  subtitle?: ReactNode
  /** Anything the reader can do to it, directly under the heading. */
  actions?: ReactNode
  /**
   * Which reading of the subject is open, in a band of its own.
   *
   * Not in the header row.
   * Sharing that row means the actions decide its width, so the band moves when the reader changes view.
   */
  views?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="relative space-y-1.5 border-b border-rule p-4">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('graph.detail.closeDetailButton')}
          className="absolute right-3 top-3 flex items-center justify-center rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:right-1.5 max-md:top-1.5 max-md:size-9"
        >
          <X className="size-3.5" />
        </button>
        {badges && <div className="flex flex-wrap items-center gap-1.5 pr-8">{badges}</div>}
        <h2 className="pr-8 text-base font-semibold leading-snug text-foreground">{title}</h2>
        {subtitle && <p className="break-all font-mono text-2xs text-muted-foreground">{subtitle}</p>}
        {actions && <div className="pt-1">{actions}</div>}
      </header>

      {views && <SurfaceBand className="px-4">{views}</SurfaceBand>}

      <div className="flex min-h-0 flex-1 flex-col space-y-5 overflow-y-auto p-4 scrollbar-thin">
        {children}
      </div>
    </div>
  )
}

/** The small caps heading every section in a detail pane takes, set in ink like the map's own signage. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>
  )
}

/** A label and its value, for the facts a subject states about itself. */
export function DetailFact({ label, value }: { label: string, value: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 text-xs">
      <span className="w-24 shrink-0 whitespace-nowrap text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate text-foreground">{value}</span>
    </div>
  )
}

/** A relation's name on a row, in small caps as the table sets a type. */
export const ROW_MARK_CLASS = 'shrink-0 text-2xs font-semibold [font-variant-caps:all-small-caps] text-muted-foreground'

/**
 * One related thing on a detail pane, opened by a press.
 * The row reads as a sentence, so a relation may be set before the name or after it.
 */
export function DetailRow({ icon: Icon, swatch, before, label, after, title, onClick, className }: {
  icon?: LucideIcon
  /** A colour mark for the thing's type, set just before its name. */
  swatch?: ReactNode
  before?: string
  label: string
  after?: string
  title?: string
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? label}
      className={cn('flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent', className)}
    >
      {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
      {before && <span className={ROW_MARK_CLASS}>{before}</span>}
      {swatch}
      <span className="line-clamp-2 min-w-0 font-medium text-foreground">{label}</span>
      {after && <span className={ROW_MARK_CLASS}>{after}</span>}
    </button>
  )
}
