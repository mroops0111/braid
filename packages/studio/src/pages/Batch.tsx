import type { BatchPlan, BatchStatus, BatchUnit, BatchUnitStatus, SkillInputOptionsResponse, SkillRunId } from '@braidhq/schema'
import type { ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, CheckCircle2, CircleDot, ClipboardCheck, FastForward, FileText, HelpCircle, Loader2, Play, PlayCircle, Search, Sparkles, StopCircle, Terminal, XCircle } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListRow } from '@/components/ListRow'
import { SkillTranscript } from '@/components/SkillTranscript'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { useLocaleFormat } from '@/lib/i18n'
import { queryKeys, useBatchStatus } from '@/lib/queries'
import { runStore } from '@/lib/runStore'
import { useRun } from '@/lib/useRun'
import { cn } from '@/lib/utils'

interface BatchPageProps {
  workspaceId: string
}

/**
 * Each batch status, read through the one table every status badge uses.
 * A stopped batch waits on a person to resume or archive it, so it takes the attention family.
 */
const BATCH_STATUS_FAMILY: Record<BatchStatus, string> = {
  idle: 'draft',
  deriving: 'running',
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  stopped: 'awaitingDecision',
  archived: 'draft',
}

function BatchStatusBadge({ status }: { status: BatchStatus }) {
  const { t } = useTranslation()
  return <StatusBadge status={BATCH_STATUS_FAMILY[status]} label={t(`review.batch.status.${status}`)} className="shrink-0" />
}

/** A phase's tone as the status whose family it borrows. */
const PHASE_STATUS: Record<PhaseTone, string> = {
  idle: 'draft',
  running: 'running',
  completed: 'completed',
  failed: 'failed',
}

// Marks in the status families, so a unit's state reads the same as the badge above it.
// A skipped unit was left out on purpose, which is not a failure, so it stays neutral.
const UNIT_ICON: Record<BatchUnitStatus, ReactNode> = {
  pending: <CircleDot className="size-4 text-muted-foreground" />,
  running: <Loader2 className="size-4 animate-spin text-info" />,
  completed: <CheckCircle2 className="size-4 text-success" />,
  failed: <XCircle className="size-4 text-danger" />,
  skipped: <FastForward className="size-4 text-muted-foreground" />,
}

export function BatchPage({ workspaceId }: BatchPageProps) {
  const { t } = useTranslation()
  const { data: plan, isLoading } = useBatchStatus(workspaceId)

  if (isLoading)
    return <div className="p-6 text-sm text-muted-foreground">{t('common.loading')}</div>

  if (!plan || plan.status === 'idle' || plan.status === 'archived')
    return <PreStart workspaceId={workspaceId} previousPlan={plan ?? null} />

  return <ActiveBatch workspaceId={workspaceId} plan={plan} />
}

function PreStart({ workspaceId, previousPlan }: { workspaceId: string, previousPlan: BatchPlan | null }) {
  const { t } = useTranslation()
  const { formatDateTime } = useLocaleFormat()
  const queryClient = useQueryClient()

  const start = useMutation({
    mutationFn: () => api.startBatch(workspaceId, true),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.batch(workspaceId) })
    },
  })

  const preview = useQuery({
    queryKey: ['batch-preview', workspaceId],
    queryFn: () => api.listSkillInputOptions(workspaceId, 'source'),
  })

  return (
    <div className="flex h-full flex-col">
      {/* The start action sits in a bar above the scroll, where the running batch keeps its own actions,
          so it stays in reach however long the list of documents below runs. */}
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-background px-4 py-2">
        <h1 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="size-4 shrink-0 text-foreground" />
          <span className="truncate">{t('review.batch.bootstrapTitle')}</span>
        </h1>
        <Button
          size="sm"
          variant="default"
          disabled={start.isPending}
          onClick={() => start.mutate()}
        >
          <PlayCircle className="size-4" />
          {start.isPending ? t('review.batch.starting') : t('review.batch.startBootstrapButton')}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6 md:px-8 md:py-8">
          {/* Next to the button's bar, so a failed start is seen where it was pressed. */}
          {start.isError && (
            <p role="alert" className="rounded-md border border-danger-border bg-danger-muted p-3 text-sm text-danger-ink">
              {start.error instanceof Error ? start.error.message : t('review.batch.failedToStart')}
            </p>
          )}

          <p className="text-sm leading-relaxed text-foreground [text-wrap:pretty]">
            {t('review.batch.bootstrapDescription')}
          </p>

          {/* Written for the one reader deciding whether to start, so it carries the ink rule across its top. */}
          <section className="rounded-md border border-border bg-card p-4 shadow-[inset_0_3px_0_var(--rule)]">
            <h2 className="text-xs font-medium text-muted-foreground">{t('review.batch.whatHappens')}</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-foreground [text-wrap:pretty]">
              {t('review.batch.whatHappensDescription')}
            </p>
          </section>

          <BatchPreviewList query={preview} />

          {previousPlan && (
            <section className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
              {t('review.batch.previousBatchPrefix')}
              <BatchStatusBadge status={previousPlan.status} />
              {t('review.batch.previousBatchMiddle', { count: previousPlan.units.length, date: formatDateTime(previousPlan.createdAt) })}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function BatchPreviewList({ query }: { query: ReturnType<typeof useQuery<SkillInputOptionsResponse, Error>> }) {
  const { t } = useTranslation()
  // A disabled or not-yet-started query is not loading but has no data either, and reading
  // that as an empty list would promise derivation before the documents ever arrived.
  if (query.isLoading || (query.data === undefined && !query.error)) {
    return (
      <section className="rounded-md border border-border bg-card p-4 text-xs text-muted-foreground">
        {t('review.batch.loadingUnits')}
      </section>
    )
  }
  if (query.error) {
    return (
      <section role="alert" className="rounded-md border border-danger-border bg-danger-muted p-4 text-xs text-danger-ink">
        {query.error.message}
      </section>
    )
  }
  const items = query.data?.items ?? []

  if (items.length === 0) {
    return (
      <section className="rounded-md border border-border bg-card p-4">
        <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Search className="size-3.5 text-muted-foreground" />
          {t('review.batch.willDeriveUnits')}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-foreground">
          {t('review.batch.willDeriveUnitsDescription')}
        </p>
      </section>
    )
  }

  return (
    <section className="rounded-md border border-border bg-card">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-xs font-medium text-muted-foreground">
          {t('review.batch.unitsWillBeProcessed', { count: items.length })}
        </h2>
      </div>
      {/* Laid out the way Build lists the same documents, the name in sans and its source in mono,
          so a reader meets one row shape for one thing. Not buttons, since nothing here opens yet. */}
      <ul>
        {items.map(item => (
          <li key={item.value} className="flex flex-col gap-1 border-b border-border px-4 py-2.5 last:border-b-0 md:flex-row md:items-center md:gap-3">
            <span className="min-w-0 flex-1 break-words text-xs leading-snug text-foreground max-md:line-clamp-2 md:truncate">{item.label}</span>
            {item.description && (
              <span className="truncate font-mono text-2xs text-muted-foreground md:max-w-48 md:shrink-0 md:text-right">{item.description}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function ActiveBatch({ workspaceId, plan }: { workspaceId: string, plan: BatchPlan }) {
  const terminal = isTerminal(plan.status)
  const activeRunId = plan.running?.skillRunId ?? null
  // Default the inspector to the active unit (live) or the most recent completed one.
  const initialRunId = activeRunId ?? lastFinishedRunId(plan.units)
  const [selectedRunId, setSelectedRunId] = useTrackedRunId(initialRunId, activeRunId)

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <BatchHeader workspaceId={workspaceId} plan={plan} terminal={terminal} />
      <BatchProgress plan={plan} />
      {terminal && <ReportBar plan={plan} />}
      {/* Side by side from md up. Below it the units stack over the log, so neither is squeezed to a sliver. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        <UnitList
          plan={plan}
          selectedRunId={selectedRunId}
          activeRunId={activeRunId}
          onSelect={setSelectedRunId}
        />
        <LogPane workspaceId={workspaceId} plan={plan} selectedRunId={selectedRunId} />
      </div>
    </div>
  )
}

function BatchHeader({ workspaceId, plan, terminal }: {
  workspaceId: string
  plan: BatchPlan
  terminal: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  // Every header action mutates the plan server-side, so they all need to refetch the same query.
  // Sharing the callback keeps each mutation declaration, to a single responsibility, its mutationFn.
  const refreshBatch = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.batch(workspaceId) })
  }
  const stop = useMutation({ mutationFn: () => api.stopBatch(workspaceId), onSuccess: refreshBatch })
  const resume = useMutation({ mutationFn: () => api.resumeBatch(workspaceId), onSuccess: refreshBatch })
  const archive = useMutation({ mutationFn: () => api.archiveBatch(workspaceId), onSuccess: refreshBatch })

  const completed = plan.units.filter(u => u.status === 'completed').length
  const hasUnfinished = plan.units.some(u => u.status === 'failed' || u.status === 'pending')
  const latestCheckpointPhase = plan.checkpointPhases[plan.checkpointPhases.length - 1]
  const checkpointRunning = latestCheckpointPhase?.status === 'running'
  const headerLabel = plan.status === 'deriving'
    ? t('review.batch.derivingUnits')
    : terminal
      ? t('review.batch.bootstrapReport')
      : checkpointRunning
        ? t('review.batch.runningCheckpoint')
        : t('review.batch.processingUnits')

  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-background px-4 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {terminal
          ? <Sparkles className="size-4 shrink-0 text-foreground" />
          : <Loader2 className="size-4 shrink-0 animate-spin text-info" />}
        <h1 className="truncate text-sm font-semibold text-foreground">{headerLabel}</h1>
        <BatchStatusBadge status={plan.status} />
        <span className="text-xs text-muted-foreground">
          {t('review.batch.unitsProcessed', { completed, total: plan.units.length })}
        </span>
        {plan.checkpointPhases.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {t('review.batch.checkpointsProgress', {
              completed: plan.checkpointPhases.filter(p => p.status === 'completed').length,
              total: plan.checkpointPhases.length,
            })}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        {terminal
          ? (
              <>
                {hasUnfinished && (
                  <Button size="sm" disabled={resume.isPending} onClick={() => resume.mutate()}>
                    <Play className="size-3.5" />
                    {resume.isPending ? t('review.batch.resuming') : t('review.batch.resumeButton')}
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={archive.isPending} onClick={() => archive.mutate()}>
                  <Archive className="size-3.5" />
                  {archive.isPending ? t('review.batch.archiving') : t('review.batch.archiveButton')}
                </Button>
              </>
            )
          : (
              <Button size="sm" variant="outline" disabled={stop.isPending} onClick={() => stop.mutate()}>
                <StopCircle className="size-3.5" />
                {stop.isPending ? t('review.batch.stopping') : t('review.batch.stopButton')}
              </Button>
            )}
      </div>
    </header>
  )
}

const PROGRESS_ORDER: readonly BatchUnitStatus[] = ['completed', 'failed', 'running', 'skipped', 'pending']
const PROGRESS_FILL: Record<BatchUnitStatus, string> = {
  completed: 'bg-success',
  failed: 'bg-danger',
  running: 'bg-info',
  skipped: 'bg-muted-foreground/40',
  pending: 'bg-transparent',
}

/**
 * How far the batch has got, drawn as the header's lower rule.
 * One segment per unit state in its status family, so a failure part way through shows where it sits in the whole,
 * rather than only as a count.
 */
function BatchProgress({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation()
  const total = plan.units.length
  const completed = plan.units.filter(unit => unit.status === 'completed').length
  return (
    <div
      role="progressbar"
      aria-label={t('review.batch.progressLabel')}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={completed}
      className="flex h-[3px] w-full shrink-0 overflow-hidden bg-rule/15"
    >
      {total > 0 && PROGRESS_ORDER.map((status) => {
        const count = plan.units.filter(unit => unit.status === status).length
        if (count === 0)
          return null
        return <span key={status} className={cn('h-full', PROGRESS_FILL[status])} style={{ width: `${(count / total) * 100}%` }} />
      })}
    </div>
  )
}

function ReportBar({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation()
  const stats = useMemo(() => summarise(plan), [plan])
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-card px-4 py-2 text-xs">
      <span className="inline-flex items-center gap-1.5 font-medium text-success-ink">
        <span aria-hidden className="size-2 rounded-full bg-success" />
        {t('review.batch.reportCompleted', { count: stats.completed })}
      </span>
      <span className={cn('inline-flex items-center gap-1.5 font-medium', stats.failed > 0 ? 'text-danger-ink' : 'text-muted-foreground')}>
        <span aria-hidden className={cn('size-2 rounded-full', stats.failed > 0 ? 'bg-danger' : 'bg-muted-foreground/40')} />
        {t('review.batch.reportFailed', { count: stats.failed })}
      </span>
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
        <ClipboardCheck aria-hidden className="size-3.5 text-muted-foreground" />
        {t('review.batch.reportProposalsApplied', { count: stats.applied })}
      </span>
      {plan.baselineTag && (
        <span className="min-w-0 text-muted-foreground md:ml-auto">
          {t('review.batch.baselineTagLabel')}
          {' '}
          <code className="rounded-sm bg-muted px-1 font-mono text-foreground [overflow-wrap:anywhere]">{plan.baselineTag}</code>
        </span>
      )}
    </div>
  )
}

function UnitList({ plan, selectedRunId, activeRunId, onSelect }: {
  plan: BatchPlan
  selectedRunId: SkillRunId | null
  activeRunId: SkillRunId | null
  onSelect: (runId: SkillRunId | null) => void
}) {
  const chunks = useMemo(() => groupUnitsByCheckpoint(plan), [plan])
  const isTerminal = plan.status === 'completed' || plan.status === 'failed' || plan.status === 'stopped' || plan.status === 'archived'

  const perUnitLabel = plan.batchPolicy?.perUnitLabel ?? plan.batchPolicy?.perUnitSkillId
  const checkpointLabel = plan.batchPolicy?.checkpointLabel ?? plan.batchPolicy?.checkpointSkillId
  return (
    <div className="flex max-h-[45%] w-full shrink-0 flex-col overflow-y-auto border-b border-border bg-card scrollbar-thin md:max-h-none md:w-72 md:border-r md:border-b-0">
      {chunks.map((chunk, idx) => (
        <ChunkSection
          key={chunk.phase?.skillRunId ?? `chunk-${idx}`}
          chunkIndex={idx}
          chunk={chunk}
          isTerminal={isTerminal}
          perUnitLabel={perUnitLabel}
          checkpointLabel={checkpointLabel}
          selectedRunId={selectedRunId}
          activeRunId={activeRunId}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

interface UnitChunk {
  units: readonly BatchUnit[]
  phase: BatchPlan['checkpointPhases'][number] | undefined
  isFinal: boolean
}

/**
 * Build the visual chunks.
 * For each committed checkpoint phase we group the units it consumed.
 * Remaining units are split into anticipated chunks, using `batchPolicy.checkpointChunkSize`,
 * so the reviewer sees the structure before any checkpoint fires.
 *
 * When `checkpointRunAtEnd` is true we also surface the mandatory final pass, even if units happen to divide evenly.
 * The orchestrator fires one more checkpoint with an empty unit list.
 */
function groupUnitsByCheckpoint(plan: BatchPlan): UnitChunk[] {
  const unitsById = new Map(plan.units.map(u => [u.id, u]))
  const consumed = new Set<string>()
  const chunks: UnitChunk[] = []
  for (const phase of plan.checkpointPhases) {
    const units: BatchUnit[] = []
    for (const id of phase.unitIds) {
      const unit = unitsById.get(id)
      if (unit) {
        units.push(unit)
        consumed.add(id)
      }
    }
    chunks.push({ units, phase, isFinal: false })
  }
  const leftovers = plan.units.filter(u => !consumed.has(u.id))
  const chunkSize = plan.batchPolicy?.checkpointChunkSize
  const runAtEnd = plan.batchPolicy?.checkpointRunAtEnd ?? false
  if (chunkSize && chunkSize > 0) {
    for (let i = 0; i < leftovers.length; i += chunkSize) {
      const slice = leftovers.slice(i, i + chunkSize)
      const isLastSlice = i + chunkSize >= leftovers.length
      chunks.push({ units: slice, phase: undefined, isFinal: isLastSlice && runAtEnd })
    }
    if (runAtEnd && leftovers.length > 0 && leftovers.length % chunkSize === 0)
      chunks.push({ units: [], phase: undefined, isFinal: true })
  }
  else if (leftovers.length > 0) {
    chunks.push({ units: leftovers, phase: undefined, isFinal: runAtEnd })
  }
  return chunks
}

type PhaseTone = 'completed' | 'failed' | 'running' | 'idle'

function aggregateUnitsTone(units: readonly BatchUnit[]): PhaseTone {
  if (units.length === 0)
    return 'idle'
  if (units.some(u => u.status === 'failed'))
    return 'failed'
  if (units.some(u => u.status === 'running'))
    return 'running'
  return units.every(u => u.status === 'completed') ? 'completed' : 'idle'
}

function ChunkSection({ chunkIndex, chunk, isTerminal, perUnitLabel, checkpointLabel, selectedRunId, activeRunId, onSelect }: {
  chunkIndex: number
  chunk: UnitChunk
  isTerminal: boolean
  perUnitLabel: string | undefined
  checkpointLabel: string | undefined
  selectedRunId: SkillRunId | null
  activeRunId: SkillRunId | null
  onSelect: (runId: SkillRunId | null) => void
}) {
  const { t } = useTranslation()
  const completedUnits = chunk.units.filter(u => u.status === 'completed').length
  const groupTone = aggregateUnitsTone(chunk.units)
  return (
    <>
      <PhaseSectionHeader
        title={perUnitLabel
          ? t('review.batch.groupWithLabel', { label: perUnitLabel, index: chunkIndex + 1 })
          : t('review.batch.group', { index: chunkIndex + 1 })}
        badge={`${completedUnits} / ${chunk.units.length}`}
        tone={groupTone}
      />
      <ul>
        {chunk.units.map(unit => (
          <UnitRow
            key={unit.id}
            unit={unit}
            actionLabel={perUnitLabel}
            active={unit.skillRunId === activeRunId && activeRunId !== null}
            selected={unit.skillRunId === selectedRunId && selectedRunId !== null}
            onSelect={() => onSelect(unit.skillRunId ?? null)}
          />
        ))}
      </ul>
      <PhaseSectionHeader
        title={(() => {
          const base = checkpointLabel
            ? t('review.batch.checkpointWithLabel', { label: checkpointLabel, index: chunkIndex + 1 })
            : t('review.batch.checkpoint', { index: chunkIndex + 1 })
          return chunk.isFinal && !chunk.phase ? t('review.batch.checkpointFinal', { base }) : base
        })()}
        badge={chunk.phase?.status === 'completed' ? '1 / 1' : '0 / 1'}
        tone={chunk.phase
          ? (chunk.phase.status === 'running' ? 'running' : chunk.phase.status === 'completed' ? 'completed' : 'failed')
          : 'idle'}
      />
      <ul>
        {chunk.phase
          ? (
              <CheckpointPhaseRow
                phase={chunk.phase}
                label={checkpointLabel}
                active={!!chunk.phase.skillRunId && chunk.phase.skillRunId === activeRunId}
                selected={!!chunk.phase.skillRunId && chunk.phase.skillRunId === selectedRunId}
                onSelect={() => onSelect(chunk.phase?.skillRunId ?? null)}
              />
            )
          : (
              <li className="border-b border-border px-4 py-3 text-xs text-muted-foreground">
                {isTerminal
                  ? t('review.batch.noCheckpointRecorded')
                  : chunk.units.length === 0
                    ? t('review.batch.finalValidationPass')
                    : t('review.batch.willRunAfterUnits')}
              </li>
            )}
      </ul>
    </>
  )
}

function PhaseSectionHeader({ title, badge, tone = 'idle' }: {
  title: string
  badge?: string
  tone?: 'idle' | 'running' | 'completed' | 'failed'
}) {
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-y border-border bg-card px-3 py-1.5">
      <span className="min-w-0 truncate text-xs font-medium text-muted-foreground">{title}</span>
      {badge && <StatusBadge status={PHASE_STATUS[tone]} label={badge} className="shrink-0" />}
    </div>
  )
}

const CHECKPOINT_PHASE_ICON: Record<BatchPlan['checkpointPhases'][number]['status'], ReactNode> = {
  running: <Loader2 className="size-3.5 animate-spin text-info" />,
  completed: <CheckCircle2 className="size-3.5 text-success" />,
  failed: <StopCircle className="size-3.5 text-danger" />,
}

function CheckpointPhaseRow({ phase, label, active, selected, onSelect }: {
  phase: BatchPlan['checkpointPhases'][number]
  label: string | undefined
  active: boolean
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const inspectable = !!phase.skillRunId
  return (
    <ListRow
      active={selected}
      onClick={() => {
        if (inspectable)
          onSelect()
      }}
      className={cn('flex-col gap-1', !inspectable && 'cursor-default', active && !selected && 'bg-info-muted')}
    >
      <span className="flex w-full items-center gap-2">
        <span className="shrink-0">{CHECKPOINT_PHASE_ICON[phase.status]}</span>
        <span className="min-w-0 flex-1 truncate text-xs leading-snug text-foreground">{t('review.batch.checkpointTitle')}</span>
        {label && <span className="shrink-0 truncate text-2xs text-muted-foreground">{label}</span>}
      </span>
      <span className="pl-5.5 text-2xs text-muted-foreground">{t('review.batch.checkpointCovers', { count: phase.unitIds.length })}</span>
      {phase.error && <span className="line-clamp-2 pl-5.5 text-xs text-danger-ink">{phase.error}</span>}
    </ListRow>
  )
}

/**
 * One unit, in the row shape Build uses for the same documents: the name in sans, where it came from in mono.
 * The running unit sits on the info ground until the reader selects something else.
 */
function UnitRow({ unit, actionLabel, active, selected, onSelect }: {
  unit: BatchUnit
  actionLabel: string | undefined
  active: boolean
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const inspectable = !!unit.skillRunId
  const origin = unit.sourceId ?? actionLabel
  return (
    <ListRow
      active={selected}
      onClick={() => {
        if (inspectable)
          onSelect()
      }}
      className={cn('flex-col gap-1', !inspectable && 'cursor-default', active && !selected && 'bg-info-muted')}
    >
      <span className="flex w-full items-start gap-2">
        <span className="mt-px shrink-0">{UNIT_ICON[unit.status]}</span>
        <span className="min-w-0 flex-1 break-words text-xs leading-snug text-foreground line-clamp-2">{unit.name}</span>
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-5.5 text-2xs text-muted-foreground">
        {origin && <span className={cn('truncate', unit.sourceId && 'font-mono')}>{origin}</span>}
        {unit.proposalIds.length > 0 && (
          <span className="inline-flex items-center gap-1 text-attention-ink">
            <ClipboardCheck aria-hidden className="size-3.5" />
            {t('review.batch.proposalCount', { count: unit.proposalIds.length })}
          </span>
        )}
        {unit.clarificationIds.length > 0 && (
          <span className="inline-flex items-center gap-1 text-attention-ink">
            <HelpCircle aria-hidden className="size-3.5" />
            {t('review.batch.clarificationCount', { count: unit.clarificationIds.length })}
          </span>
        )}
      </span>
      {unit.error && <span className="line-clamp-2 pl-5.5 text-xs text-danger-ink">{unit.error}</span>}
    </ListRow>
  )
}

function LogPane({ workspaceId, plan, selectedRunId }: {
  workspaceId: string
  plan: BatchPlan
  selectedRunId: SkillRunId | null
}) {
  const { t } = useTranslation()
  // Pull the run into the global store so SkillTranscript renders the stream.
  // The per-unit skill id comes from the plan's frozen policy, not a literal,
  // so a non-DDD ontology's per-unit skill works here too.
  const perUnitSkillId = plan.batchPolicy?.perUnitSkillId
  useEffect(() => {
    if (selectedRunId && perUnitSkillId)
      runStore.loadRun(workspaceId, selectedRunId, perUnitSkillId)
  }, [workspaceId, selectedRunId, perUnitSkillId])

  const run = useRun(workspaceId, selectedRunId ?? undefined)
  const selectedUnit = plan.units.find(u => u.skillRunId === selectedRunId)

  if (!selectedRunId) {
    return (
      <div className="flex min-h-40 flex-1 items-center justify-center bg-background px-4 text-center">
        <div className="max-w-xs text-xs text-muted-foreground">
          <FileText className="mx-auto size-4 text-muted-foreground" />
          <p className="mt-2">{t('review.batch.pickUnit')}</p>
        </div>
      </div>
    )
  }

  const events = run ? [...run.events] : []
  const running = run?.phase === 'streaming'
  const error = run?.error ?? null

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-2xs text-muted-foreground">
        <Terminal className="size-3.5" />
        <span className="font-medium text-foreground">
          {selectedUnit?.name ?? t('review.batch.unitLog')}
        </span>
        <span className="ml-auto font-mono">{selectedRunId.replace('skill-run-', '').slice(0, 8)}</span>
      </div>
      <SkillTranscript events={events} error={error} running={running} />
    </div>
  )
}

function isTerminal(status: BatchStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'stopped'
}

function lastFinishedRunId(units: readonly BatchUnit[]): SkillRunId | null {
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i]!
    if (unit.skillRunId && (unit.status === 'completed' || unit.status === 'failed'))
      return unit.skillRunId
  }
  return null
}

function summarise(plan: BatchPlan): { completed: number, failed: number, applied: number } {
  let completed = 0
  let failed = 0
  let applied = 0
  for (const unit of plan.units) {
    if (unit.status === 'completed') {
      completed += 1
      applied += unit.proposalIds.length
    }
    if (unit.status === 'failed')
      failed += 1
  }
  return { completed, failed, applied }
}

// Selected unit follows the active running unit.
// Manual clicks override until the next active change.
function useTrackedRunId(initial: SkillRunId | null, activeRunId: SkillRunId | null): [SkillRunId | null, (id: SkillRunId | null) => void] {
  const [selected, setSelected] = useState<SkillRunId | null>(initial)
  useEffect(() => {
    if (activeRunId)
      setSelected(activeRunId)
  }, [activeRunId])
  return [selected, setSelected]
}
