import type { HandoffReceipt } from './receipt'
import { CheckCircle2, CircleSlash, Clock, X, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ReferenceText } from '@/components/references/ReferenceText'
import { cn } from '@/lib/utils'

/**
 * Each outcome in its status family.
 * Applying and answering are the decision going through, so they read as success,
 * a rejection reads as danger, and setting a question aside or for later is neutral, since nothing was settled.
 */
const OUTCOME_STYLE: Record<HandoffReceipt['outcome'], { plate: string, ink: string, icon: typeof CheckCircle2 }> = {
  applied: { plate: 'border-success-border bg-success-muted', ink: 'text-success-ink', icon: CheckCircle2 },
  answered: { plate: 'border-success-border bg-success-muted', ink: 'text-success-ink', icon: CheckCircle2 },
  rejected: { plate: 'border-danger-border bg-danger-muted', ink: 'text-danger-ink', icon: XCircle },
  deferred: { plate: 'border-border bg-muted', ink: 'text-muted-foreground', icon: Clock },
  skipped: { plate: 'border-border bg-muted', ink: 'text-muted-foreground', icon: CircleSlash },
}

/** The last decision, above whatever the Inbox moved on to, until the reviewer dismisses it or decides another. */
export function ReceiptStrip({ receipt, onDismiss }: { receipt: HandoffReceipt, onDismiss: () => void }) {
  const { t } = useTranslation()
  const style = OUTCOME_STYLE[receipt.outcome]
  const Icon = style.icon
  return (
    <div role="status" className={cn('flex shrink-0 items-start gap-2.5 border-b px-4 py-2.5', style.plate)}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', style.ink)} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 max-w-[80ch] text-xs leading-snug text-foreground">
          <span className={cn('font-semibold', style.ink)}>{t(`review.receipt.${receipt.outcome}`)}</span>
          <span className="mx-1.5 text-muted-foreground" aria-hidden>·</span>
          <span className="font-semibold"><ReferenceText text={receipt.title} /></span>
        </p>
        {receipt.detail && (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{receipt.detail}</p>
        )}
        <p className="mt-0.5 text-xs text-muted-foreground">{t('review.receipt.recorded')}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('review.receipt.dismiss')}
        className="-mr-1.5 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}
