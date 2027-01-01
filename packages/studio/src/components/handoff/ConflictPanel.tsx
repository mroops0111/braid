import type { NodeId, ProposalConflict, ProposalConflictChoice, ProposalConflictResolution, ProposalMergeSuggestion } from '@braidhq/schema'
import type { TranslationKey } from '@/lib/i18n'
import { useMutation } from '@tanstack/react-query'
import { Loader2, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NodeReferenceTag } from '@/components/references/ReferenceTag'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { useRuns } from '@/lib/queries'
import { cn } from '@/lib/utils'

/** Which value settles each conflict so far, by `conflictId`. */
export type ConflictChoices = ReadonlyMap<string, ProposalConflictChoice>

/** The key a conflict's choice is held under, one per field of one node or edge. */
export function conflictId(conflict: Pick<ProposalConflict, 'key' | 'field'>): string {
  return `${conflict.key}#${conflict.field}`
}

/** Each conflict a value has been picked for, as apply takes it. A suggestion picked before it was written settles nothing. */
export function resolutionsFor(
  conflicts: readonly ProposalConflict[],
  choices: ConflictChoices,
  suggestions: readonly { key: string, field: string }[],
): ProposalConflictResolution[] {
  return conflicts.flatMap((conflict) => {
    const take: ProposalConflictChoice | undefined = choices.get(conflictId(conflict))
    if (!take)
      return []
    if (take === 'suggested' && !suggestions.some(item => item.key === conflict.key && item.field === conflict.field))
      return []
    return [{ key: conflict.key, field: conflict.field, take }]
  })
}

const SUGGESTIBLE = new Set<ProposalConflict['field']>(['name', 'description'])

const CHOICE_LABEL = {
  current: 'review.proposals.merge.current',
  proposed: 'review.proposals.merge.proposed',
  suggested: 'review.proposals.merge.suggested',
} as const satisfies Record<ProposalConflictChoice, TranslationKey>

const CHOICE_HEADING = {
  current: 'review.proposals.merge.currentHeading',
  proposed: 'review.proposals.merge.proposedHeading',
  suggested: 'review.proposals.merge.suggestedHeading',
} as const satisfies Record<ProposalConflictChoice, TranslationKey>

/**
 * What the graph and the proposal disagree on, a field at a time, with the value a reviewer picks for each.
 *
 * Shown above the change, where the error box would otherwise say why Apply will not press.
 * Each side is a card the reviewer picks whole, so the two texts are read next to the choice they make.
 * When the ontology names a skill for it, a run can write a conflicting name or description into one,
 * which appears as a third card once written.
 */
export function ConflictPanel({ workspaceId, proposalId, conflicts, suggestions, choices, onChoose, canSuggest, canWrite }: {
  workspaceId: string
  proposalId: string
  conflicts: readonly ProposalConflict[]
  suggestions: readonly ProposalMergeSuggestion[]
  choices: ConflictChoices
  onChoose: (conflict: ProposalConflict, take: ProposalConflictChoice) => void
  canSuggest: boolean
  canWrite: boolean
}) {
  const { t } = useTranslation()
  const offersSuggestion = canSuggest && canWrite && conflicts.some(conflict => SUGGESTIBLE.has(conflict.field))
  return (
    <section className="space-y-3 rounded-md border border-attention-border bg-attention-muted px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-xs font-semibold text-attention-ink">{t('review.proposals.merge.title', { count: conflicts.length })}</h3>
          <p className="text-xs text-foreground">{t('review.proposals.merge.lead')}</p>
        </div>
        {offersSuggestion && <SuggestButton workspaceId={workspaceId} proposalId={proposalId} />}
      </div>
      <ul className="space-y-3">
        {conflicts.map((conflict) => {
          const suggestion = suggestions.find(item => item.key === conflict.key && item.field === conflict.field)
          return (
            <ConflictRow
              key={conflictId(conflict)}
              conflict={conflict}
              {...(suggestion ? { suggestion } : {})}
              choice={choices.get(conflictId(conflict))}
              onChoose={take => onChoose(conflict, take)}
              disabled={!canWrite}
            />
          )
        })}
      </ul>
    </section>
  )
}

function ConflictRow({ conflict, suggestion, choice, onChoose, disabled }: {
  conflict: ProposalConflict
  suggestion?: ProposalMergeSuggestion
  choice: ProposalConflictChoice | undefined
  onChoose: (take: ProposalConflictChoice) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  const [kind, id] = splitKey(conflict.key)
  const sides: { take: ProposalConflictChoice, value: string | null }[] = [
    { take: 'current', value: conflict.current },
    { take: 'proposed', value: conflict.proposed },
    ...(suggestion ? [{ take: 'suggested' as const, value: suggestion.value }] : []),
  ]
  return (
    <li className="space-y-1.5">
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs">
        {kind === 'node' && conflict.current !== null
          ? <NodeReferenceTag nodeId={id as NodeId} className="font-medium" />
          : <span className="font-mono text-2xs">{id}</span>}
        <span className="text-muted-foreground">·</span>
        <span className="font-medium text-foreground">{t(`review.proposals.merge.field.${conflict.field}`)}</span>
      </p>
      <fieldset className={cn('grid gap-2', sides.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')} disabled={disabled}>
        <legend className="sr-only">{t(`review.proposals.merge.field.${conflict.field}`)}</legend>
        {sides.map(side => (
          <label
            key={side.take}
            className={cn(
              'flex cursor-pointer flex-col gap-1.5 rounded-md border bg-card px-2.5 py-2 text-xs',
              choice === side.take ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-foreground/30',
              disabled && 'cursor-default',
            )}
          >
            <span className="flex items-center gap-1.5">
              <input
                type="radio"
                name={`conflict-${conflict.key}-${conflict.field}`}
                checked={choice === side.take}
                onChange={() => onChoose(side.take)}
                className="accent-primary"
              />
              <span className="font-medium text-foreground">{t(CHOICE_LABEL[side.take])}</span>
              <span className="text-2xs text-muted-foreground">{t(CHOICE_HEADING[side.take])}</span>
            </span>
            <span className="max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed text-foreground scrollbar-thin">
              {sideText(conflict, side.take, side.value, t)}
            </span>
          </label>
        ))}
      </fieldset>
    </li>
  )
}

/**
 * Starts the ontology's merge skill, and shows it working until the run ends.
 * The suggestions arrive on the proposal itself, which the workspace's events refresh.
 */
function SuggestButton({ workspaceId, proposalId }: { workspaceId: string, proposalId: string }) {
  const { t } = useTranslation()
  const [runId, setRunId] = useState<string | null>(null)
  const runs = useRuns(runId ? workspaceId : undefined)
  const run = runId ? runs.data?.items.find(item => item.runId === runId) : undefined
  const running = runId !== null && (run === undefined || run.completedAt === undefined)
  const failed = run?.completedAt !== undefined && run.exitCode !== 0
  const start = useMutation({
    mutationFn: () => api.startMergeSuggestion(workspaceId, proposalId),
    onSuccess: started => setRunId(started.runId),
  })
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" disabled={start.isPending || running} onClick={() => start.mutate()}>
        {start.isPending || running ? <Loader2 className="animate-spin" /> : <Sparkles />}
        {running ? t('review.proposals.merge.suggesting') : t('review.proposals.merge.suggest')}
      </Button>
      {(failed || start.error) && (
        <p role="alert" className="text-2xs text-danger-ink">{start.error?.message ?? t('review.proposals.merge.suggestFailed')}</p>
      )}
    </div>
  )
}

function splitKey(key: string): ['node' | 'edge', string] {
  const at = key.indexOf(':')
  return [key.slice(0, at) === 'edge' ? 'edge' : 'node', key.slice(at + 1)]
}

/** A side's value as a reader sees it, with absence said in words. */
function sideText(conflict: ProposalConflict, take: ProposalConflictChoice, value: string | null, t: (key: TranslationKey) => string): string {
  if (value !== null)
    return value
  if (conflict.field !== 'presence')
    return t('review.proposals.merge.unset')
  return take === 'current' ? t('review.proposals.merge.absent') : t('review.proposals.merge.removedByProposal')
}
