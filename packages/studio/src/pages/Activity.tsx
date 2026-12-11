import type { ReactorCheckpoint, ReactorCycle, ReactorCycleId, ReactorUnit } from '@braidhq/schema'
import type { TranslationKey } from '@/lib/i18n'
import { Activity } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionTitle } from '@/components/DetailPanel'
import { EmptyState } from '@/components/EmptyState'
import { ListRow, ListRowMeta } from '@/components/ListRow'
import { PageSentinel } from '@/components/PageSentinel'
import { StatusBadge, statusDot } from '@/components/StatusBadge'
import { PageCount, SurfaceBand } from '@/components/SurfaceBand'
import { CollapseListButton, SurfaceLayout } from '@/components/SurfaceLayout'
import { useLocaleFormat } from '@/lib/i18n'
import { usePagedReactorCycles, useReactorCycle } from '@/lib/queries'
import { COMPACT_QUERY, useMediaQuery } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { RecordHeader } from './history/RecordHeader'

interface ActivityPageProps {
  workspaceId: string
}

/**
 * What a cycle came to, sorted into the status families every surface shares.
 *
 * A finished cycle with a failed unit is reported as failed rather than completed,
 * since the reader opening this list is looking for what went wrong.
 * A dropped cycle waits on a person to sync again, so it takes the attention family rather than danger.
 */
type CycleOutcome = 'running' | 'completed' | 'failed' | 'dropped'

const OUTCOME_STATUS: Record<CycleOutcome, string> = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  dropped: 'awaitingDecision',
}

const OUTCOME_LABEL: Record<CycleOutcome, TranslationKey> = {
  running: 'history.activity.outcome.running',
  completed: 'history.activity.outcome.completed',
  failed: 'history.activity.outcome.failed',
  dropped: 'history.activity.outcome.dropped',
}

// Units and the checkpoint share one vocabulary, so one table serves both.
type StepStatus = ReactorUnit['status'] | ReactorCheckpoint['status']

const STEP_STATUS: Record<StepStatus, string> = {
  queued: 'draft',
  skipped: 'draft',
  running: 'running',
  success: 'completed',
  failure: 'failed',
}

const STEP_LABEL: Record<StepStatus, TranslationKey> = {
  queued: 'history.activity.step.queued',
  skipped: 'history.activity.step.skipped',
  running: 'history.activity.step.running',
  success: 'history.activity.step.success',
  failure: 'history.activity.step.failure',
}

function outcomeOf(cycle: ReactorCycle): CycleOutcome {
  if (cycle.status === 'throttled')
    return 'dropped'
  if (cycle.status !== 'completed')
    return 'running'
  return cycle.units.some(unit => unit.status === 'failure') ? 'failed' : 'completed'
}

/**
 * Activity surface, the rich complement to the top-of-app `<ReactorBanner>`.
 * Lists every reactor cycle for the workspace (newest first) on the left,
 * renders the selected cycle's unit timeline + checkpoint on the right.
 * Live-updates via the `useWorkspaceEvents` query-invalidation hook the App mounts globally,
 * so the page stays current without its own SSE wiring.
 */
export function ActivityPage({ workspaceId }: ActivityPageProps) {
  const { t } = useTranslation()
  const list = usePagedReactorCycles(workspaceId)
  const [selectedId, setSelectedId] = useState<ReactorCycleId | null>(null)
  const cycles = list.items
  const effectiveSelected = selectedId ?? cycles[0]?.id ?? null
  const detail = useReactorCycle(workspaceId, effectiveSelected)
  const settledEmpty = !list.isLoading && !list.error && cycles.length === 0
  const compact = useMediaQuery(COMPACT_QUERY)
  const [listHidden, setListHidden] = useState<boolean | null>(null)

  // With nothing to list there is no list to show, so the page is the empty state alone,
  // without a column standing empty beside it or a Show List control that would reveal only a blank.
  if (settledEmpty) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState
          icon={Activity}
          title={t('history.activity.emptyTitle')}
          description={t('history.activity.emptyDescription')}
        />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <SurfaceLayout
        collapse={{ collapsed: listHidden ?? false, onToggle: setListHidden, showLabel: t('common.showList') }}
        list={(
          <>
            {/* The label as written rather than in the band's caps, which would set "Reactor" as an acronym. */}
            <SurfaceBand
              trailing={!compact && <CollapseListButton label={t('common.hideList')} onCollapse={() => setListHidden(true)} />}
            >
              <span className="truncate px-1 text-xs font-semibold text-foreground">{t('history.activity.reactorCycles')}</span>
              {!list.isLoading && <PageCount loaded={list.items.length} total={list.total} />}
            </SurfaceBand>
            {list.isLoading && <p className="px-4 py-3 text-xs text-muted-foreground">{t('common.loading')}</p>}
            {list.error && <p className="px-4 py-3 text-xs text-danger-ink">{t('history.activity.failedToLoad')}</p>}
            <ul className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
              {cycles.map(cycle => (
                <CycleListItem
                  key={cycle.id}
                  cycle={cycle}
                  selected={cycle.id === effectiveSelected}
                  onSelect={() => setSelectedId(cycle.id)}
                />
              ))}
              <li>
                <PageSentinel
                  loaded={cycles.length}
                  total={list.total}
                  hasMore={list.hasMore}
                  loading={list.isFetchingMore}
                  onReach={list.loadMore}
                />
              </li>
            </ul>
          </>
        )}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {!effectiveSelected && !list.isLoading && (
            <EmptyState
              icon={Activity}
              title={t('history.activity.noCycleTitle')}
              description={t('history.activity.noCycleDescription')}
            />
          )}
          {effectiveSelected && detail.data && <CycleDetail cycle={detail.data} />}
        </div>
      </SurfaceLayout>
    </div>
  )
}

function CycleListItem({ cycle, selected, onSelect }: {
  cycle: ReactorCycle
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const { formatRelativeTime } = useLocaleFormat()
  const counts = useUnitCounts(cycle.units)
  const outcome = outcomeOf(cycle)
  return (
    <ListRow active={selected} onClick={onSelect} className="flex-col items-start gap-1.5">
      {/* Title first and its facts beneath, the shape every queue in Studio shares. */}
      <span className="w-full truncate font-mono text-xs text-foreground">{cycle.sourceId}</span>
      <ListRowMeta
        parts={[
          <StatusBadge key="outcome" status={OUTCOME_STATUS[outcome]} label={t(OUTCOME_LABEL[outcome])} className="shrink-0" />,
          <span key="summary" className="min-w-0 truncate">
            {outcome === 'dropped'
              ? (cycle.throttledReason ?? t('history.activity.throttledCapReason'))
              : t('history.activity.cycleSummary', { success: counts.success, total: cycle.units.length })}
          </span>,
        ]}
        at={formatRelativeTime(cycle.startedAt)}
      />
    </ListRow>
  )
}

function CycleDetail({ cycle }: { cycle: ReactorCycle }) {
  const { t } = useTranslation()
  const { formatDateTime } = useLocaleFormat()
  const counts = useUnitCounts(cycle.units)
  const outcome = outcomeOf(cycle)
  return (
    <article className="flex min-h-0 flex-1 flex-col">
      <RecordHeader
        badges={<StatusBadge status={OUTCOME_STATUS[outcome]} label={t(OUTCOME_LABEL[outcome])} />}
        title={t('history.activity.cycleTitle', { source: cycle.sourceId })}
        subtitle={cycle.id}
      />
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <div className="max-w-3xl space-y-5 p-4">
          <section className="space-y-1 text-xs text-muted-foreground">
            <p>
              {t('history.activity.startedAt')}
              {' '}
              <span className="text-foreground">{formatDateTime(cycle.startedAt)}</span>
              {cycle.completedAt && (
                <>
                  {' · '}
                  {t('history.activity.finishedAt')}
                  {' '}
                  <span className="text-foreground">{formatDateTime(cycle.completedAt)}</span>
                </>
              )}
            </p>
            {cycle.units.length > 0 && (
              <p>{t('history.activity.countsSummary', { success: counts.success, failure: counts.failure, running: counts.running, queued: counts.queued })}</p>
            )}
          </section>
          {outcome === 'dropped' && (
            <p className="rounded-md border border-attention-border bg-attention-muted px-3 py-2 text-xs text-attention-ink">
              {t('history.activity.dropped', { reason: cycle.throttledReason ?? t('history.activity.throttledCapReason') })}
            </p>
          )}
          {cycle.units.length === 0 && outcome !== 'dropped' && (
            <p className="text-xs text-muted-foreground">{t('history.activity.noUnitsDispatched')}</p>
          )}
          {cycle.units.length > 0 && (
            <section className="space-y-2">
              <SectionTitle>{t('history.activity.unitsTitle')}</SectionTitle>
              <ol className="space-y-1">
                {cycle.units.map((unit, idx) => (
                  <StepRow
                    key={`${unit.path}-${idx}`}
                    status={unit.status}
                    name={unit.path}
                    index={idx + 1}
                    startedAt={unit.startedAt}
                    completedAt={unit.completedAt}
                    error={unit.error}
                  />
                ))}
              </ol>
            </section>
          )}
          {cycle.checkpoint && (
            <section className="space-y-2">
              <SectionTitle>{t('history.activity.checkpointTitle')}</SectionTitle>
              <ol>
                <StepRow
                  status={cycle.checkpoint.status}
                  name={cycle.checkpoint.skillId}
                  startedAt={cycle.checkpoint.startedAt}
                  completedAt={cycle.checkpoint.completedAt}
                  error={cycle.checkpoint.error}
                />
              </ol>
            </section>
          )}
        </div>
      </div>
    </article>
  )
}

/** One unit, or the checkpoint, as a row whose mark carries its status family and whose label says it in words. */
function StepRow({ status, name, index, startedAt, completedAt, error }: {
  status: StepStatus
  name: string
  index?: number
  startedAt: string | undefined
  completedAt: string | undefined
  error: string | undefined
}) {
  const { t } = useTranslation()
  const timing = startedAt && completedAt
    ? t('history.activity.seconds', { count: secondsBetween(startedAt, completedAt) })
    : null
  return (
    <li className="rounded-md border border-border bg-card px-3 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', statusDot(STEP_STATUS[status]))} />
        {index !== undefined && <span className="shrink-0 text-2xs text-muted-foreground">{index}</span>}
        <span className="min-w-0 flex-1 truncate font-mono text-foreground" title={name}>{name}</span>
        <span className="shrink-0 text-2xs text-muted-foreground">
          {t(STEP_LABEL[status])}
          {timing && ` · ${timing}`}
        </span>
      </div>
      {error && <p className="mt-1 break-words pl-4 text-xs text-danger-ink">{error}</p>}
    </li>
  )
}

function useUnitCounts(units: readonly ReactorUnit[]): {
  success: number
  failure: number
  running: number
  queued: number
} {
  return useMemo(() => {
    const counts = { success: 0, failure: 0, running: 0, queued: 0 }
    for (const unit of units)
      counts[unit.status]++
    return counts
  }, [units])
}

function secondsBetween(startIso: string, endIso: string): number {
  return Math.max(0, Math.round((Date.parse(endIso) - Date.parse(startIso)) / 1000))
}
