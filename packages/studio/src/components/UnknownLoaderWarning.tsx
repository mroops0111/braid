import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Surfaced when the user picks a loader kind that the server registered, but Studio has no per-field config form for.
 * The dialog stays usable for the known kinds,
 * and tells the user what to do about the unknown one in the passed `hint`.
 * That hint differs between the add-source flow, where the workspace exists and you edit PRODUCT.md directly,
 * and the scaffold flow, where the workspace does not exist yet, and you scaffold with the source as manual first.
 *
 * Worn in the attention family, because the next step is a person's edit by hand rather than an error.
 */
export function UnknownLoaderWarning({ kind, hint }: { kind: string, hint: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div role="note" className="rounded-md border border-attention-border bg-attention-muted p-3 text-xs">
      <p className="font-medium text-attention-ink">{t('sources.unknownLoaderTitle', { kind })}</p>
      <p className="mt-1 text-foreground">{hint}</p>
    </div>
  )
}
