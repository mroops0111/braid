import type { ReactNode } from 'react'

/**
 * The head of a record read in full on History and Activity.
 *
 * The same order `DetailPanel` gives a node, being what it is, then its name, then its identifier,
 * then what can be done to it, so a reader crossing from the map to History meets one shape.
 * Not `DetailPanel` itself, because these records fill the surface rather than a pane, and have nothing to close.
 */
export function RecordHeader({ badges, title, subtitle, actions }: {
  badges?: ReactNode
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="shrink-0 space-y-1.5 border-b border-rule px-4 py-3">
      {badges && <div className="flex flex-wrap items-center gap-1.5">{badges}</div>}
      <h2 className="break-words text-base font-semibold leading-snug text-foreground">{title}</h2>
      {subtitle && <div className="break-all font-mono text-2xs text-muted-foreground">{subtitle}</div>}
      {/* Wrapping rather than squeezed into the title row, so a narrow window keeps every label whole. */}
      {actions && <div className="flex flex-wrap items-center gap-2 pt-1">{actions}</div>}
    </header>
  )
}

/** A label and its value, where the value is prose or a name rather than an identifier. */
export function RecordFact({ label, children }: { label: string, children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 text-xs">
      <dt className="w-24 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-foreground">{children}</dd>
    </div>
  )
}
