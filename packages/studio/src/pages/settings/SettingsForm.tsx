import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * The few pieces every settings tab is built from.
 *
 * Written once, so a label, its control, and the sentence under it sit the same distance apart on every tab,
 * and a reader scanning down a form learns the rhythm on the first one.
 */

/** A section title set like signage, as every pane titles its sections. */
export function SectionTitle({ children, className }: { children: ReactNode, className?: string }) {
  return (
    <h2 className={cn('text-xs font-medium text-muted-foreground', className)}>
      {children}
    </h2>
  )
}

/** A titled group of settings, with its optional lead sentence and an action at the title's trailing edge. */
export function SettingsSection({ title, description, action, children }: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex min-h-7 items-center justify-between gap-3">
          <SectionTitle>{title}</SectionTitle>
          {action}
        </div>
        {description && <div className="max-w-prose text-xs leading-relaxed text-muted-foreground">{description}</div>}
      </div>
      {children}
    </section>
  )
}

/** A label, its control, and the sentence that explains it, always in that order and at that spacing. */
export function Field({ label, htmlFor, hint, error, children }: {
  label: ReactNode
  htmlFor?: string
  hint?: ReactNode
  error?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-foreground">{label}</label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {error && <p role="alert" className="text-xs leading-relaxed text-danger-ink">{error}</p>}
    </div>
  )
}

/**
 * An inline form opened from a section, such as a new invite or a new server.
 * A plate with the ink rule across its top, since it is written for the one person filling it in.
 */
export function FormPlate({ title, children, footer }: { title: ReactNode, children: ReactNode, footer: ReactNode }) {
  return (
    <section className="space-y-4 rounded-md border border-border bg-card p-4 shadow-[inset_0_3px_0_var(--rule)]">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
      <div className="flex flex-wrap justify-end gap-2">{footer}</div>
    </section>
  )
}

/** The neutral select every settings form uses, matched to the height and border of `Input`. */
export const SELECT_CLASS
  = 'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm text-foreground shadow-xs outline-none dark:bg-input/30 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'
