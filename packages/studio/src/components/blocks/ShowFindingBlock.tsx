import type { EvidenceSupport, ShowFinding } from '@braidhq/schema'
import { useTranslation } from 'react-i18next'
import { ReferenceText } from '@/components/references/ReferenceText'
import { StatusBadge } from '@/components/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { EvidenceRefs } from './EvidenceRefs'
import { HintText } from './HintText'

// A finding interrupts the answer's confidence, so it sits in a plate of its own.
// Only a conflict takes the signal ground, the same mark the map puts on a node with recorded doubts.
const VERDICT_PLATE: Record<ShowFinding['verdict'], string> = {
  consistent: 'border-border bg-card',
  conflict: 'border-signal-border bg-signal-muted',
  unverifiable: 'border-dashed border-border bg-transparent',
}

// A second axis from the verdict, so it is stated in the footer rather than on the rule,
// where it would read as a stronger or weaker version of the verdict.
const SUPPORT_TONE: Record<EvidenceSupport, string> = {
  corroborated: 'text-success-ink',
  partial: 'text-muted-foreground',
  thin: 'font-semibold text-foreground',
}

/**
 * An annotation on the answer, not a peer of it.
 * Reads as a callout inserted into the reading column, which is what a disagreement between two sources actually is.
 */
export function ShowFindingBlock({ block }: { block: ShowFinding }) {
  const { t } = useTranslation()
  const support = block.support
  return (
    <aside className={cn('rounded-md border px-3 py-2.5', VERDICT_PLATE[block.verdict])}>
      <div className="flex items-baseline gap-2">
        <StatusBadge status={block.verdict} label={t(`blocks.finding.verdict.${block.verdict}`)} className="shrink-0" />
        <p className="flex-1 text-xs leading-relaxed text-foreground"><ReferenceText text={block.statement} /></p>
      </div>

      <ol className="mt-2 space-y-1.5">
        {block.sides.map((side, index) => (
          <li key={index} className="flex gap-2">
            <span className="mt-0.5 shrink-0 text-2xs text-muted-foreground">
              {String.fromCodePoint(65 + index)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs leading-relaxed text-foreground/85"><ReferenceText text={side.summary} /></p>
              <EvidenceRefs refs={side.refs} className="mt-1" startClosed />
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-2 flex items-center gap-2 text-2xs text-muted-foreground">
        {/* Absent on runs recorded before support was derived. A missing
            reading is better left blank than filled in with a guess. */}
        {support !== undefined && (
          <HintText className={SUPPORT_TONE[support]} hint={t(`blocks.finding.support.${support}Hint`)}>
            {t(`blocks.finding.support.${support}`)}
          </HintText>
        )}
        {block.registered
          ? (
              <Badge variant="outline" className="text-2xs">
                {t('blocks.finding.recorded')}
              </Badge>
            )
          : (
              <HintText hint={t('blocks.finding.unrecordedHint')}>{t('blocks.finding.unrecorded')}</HintText>
            )}
      </div>

      {block.suggestedSource && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t('blocks.finding.suggestedSource', { source: block.suggestedSource })}
        </p>
      )}
    </aside>
  )
}
