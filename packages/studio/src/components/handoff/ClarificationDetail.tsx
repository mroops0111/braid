import type { Clarification, ClarificationCandidate, ClarificationStatus, ExternalReference, GraphOperation, NodeId, ProposalId } from '@braidhq/schema'
import type { ReactNode } from 'react'
import type { HandoffReceipt } from './receipt'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Clock, ExternalLink, Pencil, SkipForward, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionTitle } from '@/components/DetailPanel'
import { MentionTextarea } from '@/components/references/MentionTextarea'
import { NodeReferenceTag } from '@/components/references/ReferenceTag'
import { ReferenceText } from '@/components/references/ReferenceText'
import { StatusBadge } from '@/components/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { queryKeys, useClarificationDetail } from '@/lib/queries'
import { useTabNavigation } from '@/lib/useTabNavigation'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'

/** One reading column for the whole ticket, wide enough for an option card and narrow enough to read. */
const COLUMN = 'w-full max-w-3xl'

export interface OpsSummary {
  adds: number
  updates: number
  removes: number
  total: number
}

/**
 * Walk a candidate's proposed operations and count adds, updates, and removes,
 * fanning batch ops out into their element counts, so a single `addNodes` of three nodes reads as +3, not +1.
 */
export function summarizeOps(operations: readonly GraphOperation[]): OpsSummary {
  let adds = 0
  let updates = 0
  let removes = 0
  for (const op of operations) {
    switch (op.operation) {
      case 'addNode':
      case 'addEdge':
        adds += 1
        break
      case 'addNodes':
      case 'addEdges':
        adds += op.payloads.length
        break
      case 'removeNode':
      case 'removeEdge':
        removes += 1
        break
      case 'removeNodes':
        removes += op.nodeIds.length
        break
      case 'removeEdges':
        removes += op.edgeIds.length
        break
      case 'updateNode':
      case 'updateEdge':
        updates += 1
        break
      case 'updateNodes':
      case 'updateEdges':
        updates += op.updates.length
        break
      default: {
        const exhaustive: never = op
        throw new Error(`Unhandled GraphOperation: ${JSON.stringify(exhaustive)}`)
      }
    }
  }
  return { adds, updates, removes, total: adds + updates + removes }
}

/**
 * Short rendering of an OpsSummary for inline use, like `+2 / ~1`.
 * Returns the empty-impact phrase when total is 0, so callers can display it as-is.
 */
export function formatOpsSummary(summary: OpsSummary): string {
  if (summary.total === 0)
    return 'no graph impact'
  const parts: string[] = []
  if (summary.adds > 0)
    parts.push(`+${summary.adds}`)
  if (summary.updates > 0)
    parts.push(`~${summary.updates}`)
  if (summary.removes > 0)
    parts.push(`−${summary.removes}`)
  return parts.join(' / ')
}

/** Letter prefix for a candidate option index, such as A for 0 and B for 1. */
export function candidateLetter(index: number): string {
  return String.fromCharCode(65 + index)
}

/** Short, whitespace-collapsed excerpt of a clarification question, suitable for list rows. */
export function questionExcerpt(question: string, max = 80): string {
  const trimmed = question.trim().replace(/\s+/g, ' ')
  if (trimmed.length <= max)
    return trimmed
  return `${trimmed.slice(0, max - 1)}…`
}

const LETTER_CLASS = 'flex size-6 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold'
const LETTER_CHOSEN = {
  pending: 'border-attention bg-attention text-background',
  decided: 'border-success-border bg-background text-success-ink',
} as const
const CARD_CHOSEN = {
  pending: 'border-attention-border bg-attention-muted',
  decided: 'border-success-border bg-success-muted',
} as const

/**
 * Each clarification status, read through the one table every badge uses.
 * A pending question is a decision waiting on a person, never an alert, so it takes the attention family.
 */
const STATUS_FAMILY: Record<ClarificationStatus, string> = {
  pending: 'awaitingDecision',
  answered: 'completed',
  applied: 'applied',
  skipped: 'draft',
}

export function ClarificationDetail({
  workspaceId,
  ticket,
  onComplete,
  onSettled,
  onReceipt,
  runRecord,
}: {
  workspaceId: string
  ticket: Clarification
  onComplete: () => void
  /**
   * Called after the answer lands, for a caller that wants to act on it.
   * The Inbox continues the run that asked,
   * so the work carries on where it stopped, instead of waiting for someone to start it again.
   */
  /**
   * Called once the question is settled, whichever way.
   * A run parked on it is released by any of the three, so the caller hears about all three.
   */
  onSettled?: (ticket: Clarification) => void
  /** Told what was decided, so the surface can say so after the question has left the queue. */
  onReceipt?: (receipt: HandoffReceipt) => void
  /** The run's own account, folded under the evidence, since it is the reasoning rather than the thing decided. */
  runRecord?: ReactNode
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const canWrite = useWorkspacePolicy(workspaceId).can('handoff.write')
  const isPending = ticket.status === 'pending'
  // The two answer paths are mutually exclusive.
  // Picking an existing candidate closes the custom-answer form, and vice versa.
  // Keeping them separated avoids a hidden "picked B but also typed" state,
  // where the user cannot tell what will be submitted.
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [customDescription, setCustomDescription] = useState('')
  const [note, setNote] = useState('')
  const [skipOpen, setSkipOpen] = useState(false)
  const [skipReason, setSkipReason] = useState('')

  function invalidateClarification(): void {
    // The 3-element prefix matches every status sub-key, so the freshly-moved ticket disappears from the current list,
    // and re-appears in its new tab without manual reconciliation.
    queryClient.invalidateQueries({ queryKey: queryKeys.clarifications(workspaceId) })
  }

  const answer = useMutation({
    mutationFn: (input: { selection: { candidateId: string } | { customCandidate: { description: string } }, note?: string }) =>
      api.answerClarification(workspaceId, ticket.id, input.selection, input.note),
    onSuccess: (_, input) => {
      invalidateClarification()
      const selection = input.selection
      const chosen = 'candidateId' in selection
        ? ticket.candidates.find(candidate => candidate.id === selection.candidateId)?.description
        : selection.customCandidate.description
      onReceipt?.({ outcome: 'answered', title: questionExcerpt(ticket.question), ...(chosen ? { detail: chosen } : {}) })
      onSettled?.(ticket)
      onComplete()
    },
  })

  // Deferring gives up the conversation, not the question.
  // Only a question a run is parked on has a conversation to give up, so it is offered nowhere else.
  const defer = useMutation({
    mutationFn: () => api.deferClarification(workspaceId, ticket.id),
    onSuccess: () => {
      invalidateClarification()
      onReceipt?.({ outcome: 'deferred', title: questionExcerpt(ticket.question) })
      onSettled?.(ticket)
      onComplete()
    },
  })

  const skip = useMutation({
    mutationFn: (reason: string) =>
      api.skipClarification(workspaceId, ticket.id, reason),
    onSuccess: (_, reason) => {
      invalidateClarification()
      onReceipt?.({ outcome: 'skipped', title: questionExcerpt(ticket.question), detail: reason })
      onSettled?.(ticket)
      onComplete()
    },
  })

  const trimmedCustom = customDescription.trim()
  const trimmedNote = note.trim()
  const customReady = customOpen && trimmedCustom.length > 0
  const existingReady = !customOpen && selectedCandidateId !== null
  const canAnswer = (customReady || existingReady) && !answer.isPending

  // For terminal states, fetch the projected answerNote and skipReason, once, and thread them down.
  // Lets the answered candidate row show the rationale inline, the same anchor as the editable rationale on pending,
  // instead of dumping it in the footer.
  const detail = useClarificationDetail(workspaceId, isPending ? null : ticket.id)
  const terminalAnswerNote = !isPending ? detail.data?.answerNote : undefined
  const projectedSkipReason = ticket.status === 'skipped' ? detail.data?.skipReason : undefined

  // A failure belongs to the action that raised it, so switching to another action starts it clean.
  function clearErrors(): void {
    answer.reset()
    defer.reset()
    skip.reset()
  }
  function pickExisting(id: string): void {
    clearErrors()
    setSelectedCandidateId(id)
    setCustomOpen(false)
    setCustomDescription('')
  }
  function openCustom(): void {
    clearErrors()
    setCustomOpen(true)
    setSelectedCandidateId(null)
  }
  function closeCustom(): void {
    clearErrors()
    setCustomOpen(false)
    setCustomDescription('')
  }

  function submitAnswer(): void {
    const optionalNote = trimmedNote.length > 0 ? trimmedNote : undefined
    if (customReady) {
      answer.mutate({
        selection: { customCandidate: { description: trimmedCustom } },
        ...(optionalNote ? { note: optionalNote } : {}),
      })
      return
    }
    if (existingReady && selectedCandidateId) {
      answer.mutate({
        selection: { candidateId: selectedCandidateId },
        ...(optionalNote ? { note: optionalNote } : {}),
      })
    }
  }

  const answerButtonLabel = (() => {
    if (customReady)
      return t('review.clarify.answerWithCustomButton')
    if (selectedCandidateId !== null) {
      const idx = ticket.candidates.findIndex(c => c.id === selectedCandidateId)
      if (idx >= 0)
        return t('review.clarify.answerWithButton', { letter: candidateLetter(idx) })
    }
    return t('review.clarify.answerButton')
  })()

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Question, options, evidence and the buttons that answer share one reading column,
          left-aligned with the list and the header as every reading surface is, so they end at one edge. */}
      <header className="shrink-0 border-b border-rule px-4 py-3">
        <div className={cn(COLUMN, 'space-y-1.5')}>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={STATUS_FAMILY[ticket.status]} label={t(`review.clarify.status.${ticket.status}`)} />
          </div>
          <h2 className="text-base font-semibold leading-snug text-foreground">
            <ReferenceText text={ticket.question} />
          </h2>
          <p className="break-all font-mono text-2xs text-muted-foreground">{ticket.id}</p>
        </div>
      </header>

      {/* The options come first and the evidence under them, scrolling together beneath the question,
          so a long context never pushes the choice, or the buttons that make it, out of the pane. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scrollbar-thin">
        <div className={cn(COLUMN, 'space-y-5')}>
          <section>
            <SectionTitle>{isPending ? t('review.clarify.optionsTitle') : t('review.clarify.decisionTitle')}</SectionTitle>
            <CandidatesList
              candidates={ticket.candidates}
              isPending={isPending}
              selectedCandidateId={selectedCandidateId}
              appliedCandidateId={ticket.selectedCandidateId ?? null}
              onSelect={pickExisting}
              note={note}
              onNoteChange={setNote}
              terminalAnswerNote={terminalAnswerNote ?? null}
            />
            {isPending && (
              <CustomAnswerSection
                open={customOpen}
                value={customDescription}
                onOpen={openCustom}
                onClose={closeCustom}
                onChange={setCustomDescription}
                letter={candidateLetter(ticket.candidates.length)}
                note={note}
                onNoteChange={setNote}
              />
            )}
          </section>

          <FiledContext ticket={ticket} />

          {ticket.externalReferences && ticket.externalReferences.length > 0 && (
            <ExternalRefs refs={ticket.externalReferences} />
          )}

          {runRecord}
        </div>
      </div>

      {isPending && canWrite && (
        <div className="shrink-0 border-t border-border bg-background px-4 py-3">
          <div className={cn(COLUMN, 'space-y-3')}>
            {!skipOpen
              ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        clearErrors()
                        setSkipOpen(true)
                      }}
                      disabled={answer.isPending}
                    >
                      <SkipForward />
                      {t('review.clarify.skipButton')}
                    </Button>
                    {ticket.answerMode === 'resumes' && (
                    // What Later does takes a sentence to say, so it is reachable by focus as well as hover.
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={answer.isPending || defer.isPending}
                            onClick={() => defer.mutate()}
                          >
                            <Clock />
                            {t('review.clarify.deferButton')}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-64">{t('review.clarify.deferHint')}</TooltipContent>
                      </Tooltip>
                    )}
                    <Button
                      size="sm"
                      disabled={!canAnswer}
                      onClick={submitAnswer}
                    >
                      <Check />
                      {answerButtonLabel}
                    </Button>
                  </div>
                )
              : (
                  <SkipForm
                    value={skipReason}
                    onChange={setSkipReason}
                    onCancel={() => {
                      clearErrors()
                      setSkipOpen(false)
                      setSkipReason('')
                    }}
                    onSubmit={() => skip.mutate(skipReason.trim())}
                    isPending={skip.isPending}
                  />
                )}
            {(answer.error || defer.error || skip.error) && (
              <p role="alert" className="rounded-md border border-danger-border bg-danger-muted px-3 py-2 text-xs text-danger-ink">
                {((answer.error ?? defer.error ?? skip.error) as Error).message}
              </p>
            )}
          </div>
        </div>
      )}

      {!isPending && (
        <TerminalFooter ticket={ticket} skipReason={projectedSkipReason ?? null} />
      )}
    </div>
  )
}

/**
 * Inline "+ Add my own answer" form.
 * When the reviewer's actual answer matches no candidate, they author one here.
 * The server appends it to the ticket on submit, so it shows up in the candidates list afterwards.
 */
function CustomAnswerSection({
  open,
  value,
  onOpen,
  onClose,
  onChange,
  letter,
  note,
  onNoteChange,
}: {
  open: boolean
  value: string
  onOpen: () => void
  onClose: () => void
  onChange: (next: string) => void
  letter: string
  note: string
  onNoteChange: (next: string) => void
}) {
  const { t } = useTranslation()
  if (!open) {
    return (
      <div className="mt-1.5">
        <button
          type="button"
          onClick={onOpen}
          className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-rule hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Pencil className="size-3.5" />
          {t('review.clarify.addOwnAnswer')}
        </button>
      </div>
    )
  }
  return (
    <div className="mt-1.5">
      <div className="rounded-md border border-attention-border bg-attention-muted">
        <div className="space-y-2 px-3 py-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className={cn(LETTER_CLASS, LETTER_CHOSEN.pending)}>
                {letter}
              </span>
              {t('review.clarify.customAnswer')}
            </span>
            <button
              type="button"
              onClick={onClose}
              title={t('review.clarify.discardButton')}
              aria-label={t('review.clarify.discardButton')}
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <MentionTextarea
            id="clarification-custom-answer"
            autoFocus
            value={value}
            onChange={onChange}
            rows={3}
            compact
            placeholder={t('review.clarify.customAnswerPlaceholder')}
          />
          <p className="text-xs text-muted-foreground">
            {t('review.clarify.customAnswerHint')}
          </p>
        </div>
        <div className="border-t border-attention-border px-3 py-2">
          <InlineRationale
            slot={{ mode: 'edit', value: note, onChange: onNoteChange }}
            candidateLetter={letter}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * Background a human attached when filing the issue.
 * Skill-authored tickets leave both fields empty, so the section hides itself,
 * which keeps the AI-authored detail pane exactly as it was.
 */
function FiledContext({ ticket }: { ticket: Clarification }) {
  const { t } = useTranslation()
  if (!ticket.context && !ticket.relatedNode)
    return null
  return (
    <section className="space-y-1.5">
      <SectionTitle>{t('review.clarify.contextTitle')}</SectionTitle>
      {ticket.relatedNode && (
        <div className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0 whitespace-nowrap">{t('review.clarify.relatedNodeLabel')}</span>
          <NodeReferenceTag nodeId={ticket.relatedNode} />
        </div>
      )}
      {ticket.context && (
        // Body size with room between lines, since this is the reading the decision rests on and it is dense with names.
        <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">
          <ReferenceText text={ticket.context} />
        </p>
      )}
    </section>
  )
}

function ExternalRefs({ refs }: { refs: readonly ExternalReference[] }) {
  const { t } = useTranslation()
  return (
    <section>
      <SectionTitle>{t('review.clarify.externalSources')}</SectionTitle>
      <ul className="mt-1.5 space-y-1">
        {refs.map((ref, i) => (
          <li key={i} className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" className="text-2xs text-muted-foreground">
              {ref.kind}
            </Badge>
            <a
              href={ref.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"
            >
              {ref.label ?? ref.url}
              <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

function CandidatesList({
  candidates,
  isPending,
  selectedCandidateId,
  appliedCandidateId,
  onSelect,
  note,
  onNoteChange,
  terminalAnswerNote,
}: {
  candidates: readonly ClarificationCandidate[]
  isPending: boolean
  selectedCandidateId: string | null
  appliedCandidateId: string | null
  onSelect: (id: string) => void
  note: string
  onNoteChange: (next: string) => void
  /**
   * Read-only rationale from the GET projection.
   * Surfaced inline under the answered candidate, so the visual anchor matches the editable rationale on pending.
   */
  terminalAnswerNote: string | null
}) {
  const { t } = useTranslation()
  if (candidates.length === 0) {
    return (
      <p className="mt-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
        {t('review.clarify.noCandidates')}
      </p>
    )
  }
  return (
    <ul className="mt-1.5 space-y-1.5" role={isPending ? 'radiogroup' : undefined}>
      {candidates.map((candidate, index) => {
        const isSelected = isPending
          ? selectedCandidateId === candidate.id
          : appliedCandidateId === candidate.id
        // Editable on pending and active, read-only on terminal and active, if a note exists, null otherwise.
        // The card layout stays the same, only the inner control changes.
        const inlineNote = isPending && isSelected
          ? { mode: 'edit' as const, value: note, onChange: onNoteChange }
          : !isPending && isSelected && terminalAnswerNote
              ? { mode: 'view' as const, value: terminalAnswerNote }
              : null
        return (
          <CandidateRow
            key={candidate.id}
            candidate={candidate}
            letter={candidateLetter(index)}
            isPending={isPending}
            active={isSelected}
            dimmed={!isPending && appliedCandidateId !== null && appliedCandidateId !== candidate.id}
            onSelect={() => onSelect(candidate.id)}
            inlineNote={inlineNote}
          />
        )
      })}
    </ul>
  )
}

type InlineNote =
  | { mode: 'edit', value: string, onChange: (next: string) => void }
  | { mode: 'view', value: string }
  | null

function CandidateRow({
  candidate,
  letter,
  isPending,
  active,
  dimmed,
  onSelect,
  inlineNote,
}: {
  candidate: ClarificationCandidate
  letter: string
  isPending: boolean
  active: boolean
  dimmed: boolean
  onSelect: () => void
  /**
   * Anchored rationale slot, identical visual position across statuses.
   * `edit` renders a textarea when pending and selected.
   * `view` renders a read-only quote, when answered or applied and selected and a projection note exists.
   * `null` hides the slot entirely.
   */
  inlineNote: InlineNote
}) {
  const { t } = useTranslation()
  const summary = summarizeOps(candidate.proposedOperations)
  const nodeIds = collectNodeIds(candidate)

  // The option a person is choosing wears the attention family, since it is their decision in the making.
  // Once decided, the chosen one reads as success, and the rest step back in ink rather than in opacity.
  const chosenFamily = isPending ? 'pending' : 'decided'
  const cardClass = cn(
    'rounded-md border transition-colors',
    active
      ? CARD_CHOSEN[chosenFamily]
      : isPending
        ? 'border-border bg-card hover:bg-accent'
        : 'border-border bg-card',
  )

  // The inner row lays out a letter chip, then the description and impact.
  // Always rendered, only the wrapping element flips,
  // between an interactive <button> (pending) and a passive <div> (terminal).
  const innerRow = (
    <div className="flex w-full items-start gap-3 px-3 py-2 text-left">
      <span className={cn('mt-0.5', LETTER_CLASS, active ? LETTER_CHOSEN[chosenFamily] : 'border-border text-foreground')}>
        {letter}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('max-w-[70ch] text-sm leading-snug', dimmed ? 'text-muted-foreground' : 'text-foreground')}>{candidate.description}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="font-medium">{t('review.clarify.impact')}</span>
          {summary.total === 0
            ? <span>{t('review.clarify.noGraphImpact')}</span>
            : (
                <>
                  {summary.adds > 0 && <span className="font-medium text-success-ink">{t('review.clarify.addedCount', { count: summary.adds })}</span>}
                  {summary.updates > 0 && <span className="font-medium text-info-ink">{t('review.clarify.updatedCount', { count: summary.updates })}</span>}
                  {summary.removes > 0 && <span className="font-medium text-danger-ink">{t('review.clarify.removedCount', { count: summary.removes })}</span>}
                </>
              )}
        </p>
      </div>
    </div>
  )

  // Same reason as the rationale below, a tag is a button, and a button inside the radio button would be invalid HTML.
  const references = nodeIds.length > 0
    ? (
        <div className="flex flex-wrap gap-1 pb-2 pl-11 pr-3 text-2xs">
          {nodeIds.map(id => <NodeReferenceTag key={id} nodeId={id} />)}
        </div>
      )
    : null

  // Rationale lives in the same card as the row, but as a sibling of the click target,
  // so it is not a textarea-inside-button, which is invalid HTML, and clicks inside it do not bubble to the radio.
  const rationale = inlineNote !== null
    ? (
        <div className={cn('border-t px-3 py-2', isPending ? 'border-attention-border' : 'border-success-border')}>
          <InlineRationale slot={inlineNote} candidateLetter={letter} />
        </div>
      )
    : null

  return (
    <li className={cardClass}>
      {isPending
        ? (
            <button
              type="button"
              role="radio"
              aria-checked={active}
              onClick={onSelect}
              className="block w-full"
            >
              {innerRow}
            </button>
          )
        : innerRow}
      {references}
      {rationale}
    </li>
  )
}

/**
 * Rationale slot rendered inline under the active candidate.
 * Same position and label whether the row is editable, pending and selected, or read-only with a projection note.
 * The consistency lets reviewers form one mental model,
 * that rationale lives under the chosen answer across the lifetime.
 */
function InlineRationale({
  slot,
  candidateLetter,
}: {
  slot: Exclude<InlineNote, null>
  candidateLetter: string
}) {
  const { t } = useTranslation()
  if (slot.mode === 'view') {
    return (
      <div>
        <div className="text-xs font-medium text-muted-foreground">
          {t('review.clarify.rationale')}
        </div>
        <p className="mt-1 whitespace-pre-wrap rounded-md border border-border bg-card px-2 py-1.5 text-xs text-foreground">
          {slot.value}
        </p>
      </div>
    )
  }
  return (
    <div>
      <label
        htmlFor={`clarification-rationale-${candidateLetter}`}
        className="text-xs font-medium text-foreground"
      >
        {t('review.clarify.rationale')}
        <span className="ml-1 font-normal text-muted-foreground">{t('review.clarify.optionalLabel')}</span>
      </label>
      <div className="mt-1">
        <MentionTextarea
          id={`clarification-rationale-${candidateLetter}`}
          value={slot.value}
          onChange={slot.onChange}
          rows={2}
          compact
          placeholder={t('review.clarify.rationalePlaceholder', { letter: candidateLetter })}
        />
      </div>
    </div>
  )
}

function collectNodeIds(candidate: ClarificationCandidate): NodeId[] {
  const ids = new Set<NodeId>()
  for (const op of candidate.proposedOperations) {
    switch (op.operation) {
      case 'addNode':
        if (op.payload.id)
          ids.add(op.payload.id)
        break
      case 'addNodes':
        for (const n of op.payloads) {
          if (n.id)
            ids.add(n.id)
        }
        break
      case 'removeNode':
        ids.add(op.nodeId)
        break
      case 'removeNodes':
        for (const id of op.nodeIds)
          ids.add(id)
        break
      case 'updateNode':
        ids.add(op.nodeId)
        break
      case 'updateNodes':
        for (const u of op.updates)
          ids.add(u.nodeId)
        break
      // Edge ops are intentionally no-ops here, GraphNavigation has no edge-side selection yet.
      // Enumerating them keeps the switch exhaustive, so adding a 13th discriminant compile-errors.
      case 'addEdge':
      case 'addEdges':
      case 'removeEdge':
      case 'removeEdges':
      case 'updateEdge':
      case 'updateEdges':
        break
      default: {
        const exhaustive: never = op
        throw new Error(`Unhandled GraphOperation: ${JSON.stringify(exhaustive)}`)
      }
    }
  }
  return [...ids]
}

function SkipForm({ value, onChange, onCancel, onSubmit, isPending }: {
  value: string
  onChange: (v: string) => void
  onCancel: () => void
  onSubmit: () => void
  isPending: boolean
}) {
  const { t } = useTranslation()
  const hasReason = value.trim().length > 0
  // Setting a question aside settles nothing and destroys nothing, so the form stays on a neutral plate.
  return (
    <div className="space-y-2 rounded-md border border-border bg-muted px-3 py-2">
      <label htmlFor="clarification-skip-reason" className="text-xs font-medium text-muted-foreground">
        {t('review.clarify.skipReasonLabel')}
      </label>
      <textarea
        id="clarification-skip-reason"
        autoFocus
        value={value}
        onChange={e => onChange(e.target.value)}
        rows={3}
        placeholder={t('review.clarify.skipReasonPlaceholder')}
        className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={isPending}>{t('common.cancel')}</Button>
        <Button size="sm" disabled={!hasReason || isPending} onClick={onSubmit}>
          {isPending ? t('review.clarify.skipping') : t('review.clarify.confirmSkipButton')}
        </Button>
      </div>
    </div>
  )
}

function TerminalFooter({ ticket, skipReason }: { ticket: Clarification, skipReason: string | null }) {
  const { t } = useTranslation()
  // The reviewer's rationale (answerNote) for answered or applied tickets,
  // is rendered inline under the selected candidate, not here,
  // so the visual anchor matches the editable rationale on pending.
  // The footer is reserved for what happens next, the proposal it became, or a skip reason, which has no candidate to anchor to.
  const footerClass = 'shrink-0 space-y-1.5 border-t border-border bg-card px-4 py-3 text-xs text-muted-foreground'
  if (ticket.status === 'answered') {
    return (
      <footer className={footerClass}>
        {ticket.answeredBy ? t('review.clarify.answeredActor', { name: ticket.answeredBy }) : t('review.clarify.answeredNoActor')}
        {' '}
        {t('review.clarify.answeredNext')}
      </footer>
    )
  }
  if (ticket.status === 'applied') {
    return (
      <footer className={footerClass}>
        {ticket.proposalId
          ? (
              <>
                {t('review.clarify.appliedMaterialisedPrefix')}
                {' '}
                <AppliedProposalChip proposalId={ticket.proposalId} />
                {t('review.clarify.appliedMaterialisedSuffix')}
              </>
            )
          : <span>{t('review.clarify.appliedNoProposal')}</span>}
      </footer>
    )
  }
  // Skipped tickets have no selectedCandidate to anchor the reason under, so the footer is the right home for it.
  return (
    <footer className={footerClass}>
      <div>
        {ticket.answeredBy ? t('review.clarify.skippedActor', { name: ticket.answeredBy }) : t('review.clarify.skippedNoActor')}
      </div>
      {skipReason && (
        <p className="whitespace-pre-wrap rounded-md border border-border bg-muted px-3 py-2 text-foreground">
          {skipReason}
        </p>
      )}
    </footer>
  )
}

/**
 * Click-through chip linking an applied ticket to the Proposal, it materialised.
 * Switches to the Proposals tab and asks it to focus the target.
 * ProposalsPage handles the cross-status lookup.
 */
function AppliedProposalChip({ proposalId }: { proposalId: ProposalId }) {
  const { t } = useTranslation()
  const nav = useTabNavigation()
  if (!nav) {
    return (
      <span className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
        →
        {' '}
        {proposalId}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={() => nav.focusProposal(proposalId)}
      className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title={t('review.clarify.openInProposalsButton')}
    >
      →
      {' '}
      {proposalId}
    </button>
  )
}
