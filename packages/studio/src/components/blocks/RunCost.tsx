import type { RunStats } from '@/lib/blocks/runStats'
import { useTranslation } from 'react-i18next'

/**
 * What the run cost, under the record of it.
 *
 * Kept out of the heading because it is not what anybody came to read.
 * It belongs to the log, so it sits at the end of the log, where somebody checking a run's expense already is.
 * The words are translated here rather than in `formatStats`, which has no locale to hand.
 */
export function RunCost({ stats }: { stats: RunStats | null }) {
  const { t } = useTranslation()
  if (!stats)
    return null
  const parts = [
    stats.turns != null ? t('transcript.turnCount', { count: stats.turns }) : null,
    stats.durationMs != null ? t('transcript.durationMinutes', { value: (stats.durationMs / 1000 / 60).toFixed(1) }) : null,
    stats.costUsd != null ? `$${stats.costUsd.toFixed(2)}` : null,
  ].filter(Boolean)
  return (
    <p className="shrink-0 border-t border-border px-4 py-2 text-right text-2xs text-muted-foreground">
      {parts.join(' · ')}
    </p>
  )
}
