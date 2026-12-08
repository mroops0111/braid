import type { Clarification, CoverageStage, Locale, ProposalId, RunRecord } from '@braidhq/schema'
import type { ReactNode } from 'react'
import type { Placement } from '@/components/handoff/placement'
import type { HandoffReceipt } from '@/components/handoff/receipt'
import type { Item } from '@/lib/inboxItems'
import { localize } from '@braidhq/schema'
import { ChevronDown, ChevronRight, Inbox as InboxIcon, Loader2 } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RunBlocks } from '@/components/blocks/RunBlocks'
import { EmptyState } from '@/components/EmptyState'
import { cardTitle } from '@/components/graph/map/layout'
import { PaletteProvider, usePalette, usePaletteContext } from '@/components/graph/usePalette'
import { ClarificationDetail, questionExcerpt } from '@/components/handoff/ClarificationDetail'
import { NO_PLACEMENT, placeClarification, placeProposal, useRegionIndex } from '@/components/handoff/placement'
import { firstSentence, type PreviewView, ProposalDetail } from '@/components/handoff/ProposalDetail'
import { ReceiptStrip } from '@/components/handoff/ReceiptStrip'
import { ListRow, ListRowMeta, ListRowTitle } from '@/components/ListRow'
import { ReferenceLabel } from '@/components/references/ReferenceLabel'
import { RunTranscript } from '@/components/RunTranscript'
import { SurfaceBand } from '@/components/SurfaceBand'
import { CollapseListButton, SurfaceLayout } from '@/components/SurfaceLayout'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { useLocaleFormat } from '@/lib/i18n'
import { buildItems } from '@/lib/inboxItems'
import { useClarificationByStatus, useCoverage, useMe, useProposalsByStatus, useRuns, useWorkspaceMembers } from '@/lib/queries'
import { runStore } from '@/lib/runStore'
import { useRun } from '@/lib/useRun'
import { useWorkspacePolicy } from '@/policy'

type KindFilter = 'all' | 'clarifications' | 'proposals'

/** The group key for items no run raised. */
const NO_RUN = '__no-run__'

export function InboxPage({ workspaceId, focusedProposalId, onFocusConsumed }: {
  workspaceId: string
  /** A proposal named from another surface, selected once and then let go. */
  focusedProposalId?: ProposalId | null
  onFocusConsumed?: () => void
}) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<KindFilter>('all')
  const [listOpen, setListOpen] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  // Held here, above the layout that swaps tree at `lg`, so a resize keeps the reader on the tab they chose.
  const [proposalView, setProposalView] = useState<PreviewView>('list')
  // The last decision, said once the record has left the queue, until it is dismissed or replaced by the next.
  const [receipt, setReceipt] = useState<HandoffReceipt | null>(null)
  const { data: me } = useMe()
  const { data: members } = useWorkspaceMembers(workspaceId)
  const seesEveryone = useWorkspacePolicy(workspaceId).can('workspace.manage')

  const clarifications = useClarificationByStatus(workspaceId, 'pending', showAll)
  const answered = useClarificationByStatus(workspaceId, 'answered')
  const proposals = useProposalsByStatus(workspaceId, 'pending', showAll)
  const coverage = useCoverage(workspaceId)
  const isLoading = clarifications.isLoading || proposals.isLoading

  const items = useMemo<Item[]>(() => buildItems({
    pending: clarifications.data?.items ?? [],
    proposals: proposals.data?.items ?? [],
    running: (coverage.data?.cards ?? []).filter(card => card.state === 'running'),
  }), [clarifications.data, proposals.data, coverage.data])

  const shown = useMemo(() => kind === 'all' ? items : items.filter(item => matchesFilter(item, kind)), [items, kind])
  const selected = shown.find(item => item.id === selectedId) ?? null

  // A deep link outranks landing on the first item, and is consumed once,
  // so the reader is free to move on without being dragged back.
  useEffect(() => {
    if (!focusedProposalId)
      return
    if (!items.some(item => item.id === focusedProposalId))
      return
    setKind('all')
    setSelectedId(focusedProposalId)
    onFocusConsumed?.()
  }, [focusedProposalId, items, onFocusConsumed])

  // Land on something rather than an empty pane, and re-land after answering clears the current one.
  // Working a queue should not cost a click per item.
  useEffect(() => {
    if (selected || isLoading || shown.length === 0)
      return
    setSelectedId(shown[0]!.id)
  }, [selected, isLoading, shown])

  /**
   * Carry the run on, once nothing of its is still open.
   *
   * Answering, deferring, and setting aside all release it, because the run asked in order to keep going,
   * and every one of those is a decision it can go on from.
   * What it is told each was is the server's to say, read off the record rather than sent from here.
   *
   * A run parked on three questions is parked on all three, so settling the first must not restart it,
   * and strand the other two pointing at a conversation that has moved.
   * Asked of the server rather than of the cache,
   * because the decision that triggered this is what makes the cache wrong, for exactly as long as it takes to refetch.
   */
  const continueRun = useCallback((ticket: Clarification) => {
    const runId = ticket.skillRunId
    if (!runId || ticket.answerMode !== 'resumes')
      return
    void (async () => {
      const remaining = await api.listClarification(workspaceId, 'pending')
      const stillOpen = remaining.items.some(
        item => item.skillRunId === runId && item.answerMode === 'resumes',
      )
      if (stillOpen)
        return
      await runStore.resumeAfterAnswer({
        workspaceId,
        skillId: 'inbox',
        threadId: runId,
        clarificationId: ticket.id,
      })
    })().catch(() => {
      // The decision is recorded either way, so nothing is lost that a person has to enter again.
      // An answer a run cannot take up is still the clarify skill's to pick up.
      // A deferral or a set-aside is not, and that run stays stopped, which nothing here can currently say.
    })
  }, [workspaceId])

  const palette = usePalette(workspaceId)
  const regionIndex = useRegionIndex(workspaceId)
  const runs = useRuns(workspaceId)
  const runsById = useMemo(() => new Map((runs.data?.items ?? []).map(run => [run.runId as string, run])), [runs.data])
  // Placed against the graph once per item, since a queue row and the detail both lead with where the change lands.
  const placements = useMemo(() => {
    const out = new Map<string, Placement>()
    if (!regionIndex)
      return out
    for (const item of items) {
      if (item.kind === 'proposal')
        out.set(item.id, placeProposal(regionIndex.snapshot, regionIndex.index, item.record.operations, regionIndex.hierarchy))
      else if (item.kind === 'question')
        out.set(item.id, placeClarification(regionIndex.snapshot, regionIndex.index, item.record))
      else if (item.kind === 'parked')
        out.set(item.id, placeClarification(regionIndex.snapshot, regionIndex.index, item.questions[0]!))
    }
    return out
  }, [items, regionIndex])
  const groups = useMemo(() => groupByRun(shown), [shown])
  // The order rows are drawn in, which is what j and k step through.
  const ordered = useMemo(() => groups.flatMap(group => group.items), [groups])
  const listRef = useRef<HTMLUListElement>(null)

  const select = useCallback((id: string) => {
    setSelectedId(id)
    setReceipt(null)
  }, [])

  // j and k step through the queue the way they do in a mail client, and the row they land on takes focus,
  // so Enter presses it, which is what opens it from a list laid over the surface on a narrow window.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target))
        return
      if (event.key !== 'j' && event.key !== 'k')
        return
      if (ordered.length === 0)
        return
      const at = ordered.findIndex(item => item.id === selectedId)
      const next = event.key === 'j' ? Math.min(ordered.length - 1, at + 1) : Math.max(0, at - 1)
      const target = ordered[next]!
      event.preventDefault()
      select(target.id)
      listRef.current?.querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(target.id)}"]`)?.closest('button')?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ordered, selectedId, select])

  const clarificationCount = items.filter(item => item.kind === 'parked' || item.kind === 'question').length
  const proposalCount = items.filter(item => item.kind === 'proposal').length
  const waitingOnClarify = answered.data?.items.length ?? 0

  return (
    // The height context SurfaceLayout needs.
    // Without it the pane lays out at its content height,
    // and anything pinned to the bottom of a detail ends up below the fold.
    <div className="flex h-full flex-col">
      <SurfaceLayout
        // A little wider than the default list, so the three filters and their counts fit in English as well.
        listClassName="lg:w-80"
        collapse={{ collapsed: !listOpen, onToggle: next => setListOpen(!next), showLabel: t('common.showList') }}
        list={(
          <>
            <SurfaceBand trailing={(
              <div className="flex items-center gap-1">
                {/* Nothing to disambiguate on a solo workspace, every item is yours. */}
                {seesEveryone && (members?.items.length ?? 0) > 1 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant={showAll ? 'default' : 'ghost'}
                        size="sm"
                        className="h-7 text-xs"
                        aria-pressed={showAll}
                        onClick={() => setShowAll(!showAll)}
                      >
                        {showAll ? t('inbox.showingAll') : t('inbox.mineOnly')}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{showAll ? t('inbox.showingAllTooltip') : t('inbox.mineOnlyTooltip')}</TooltipContent>
                  </Tooltip>
                )}
                <CollapseListButton label={t('common.hideList')} onCollapse={() => setListOpen(false)} />
              </div>
            )}
            >
              <Tabs value={kind} onValueChange={value => setKind(value as KindFilter)}>
                {/* Tight enough that the three filters and their counts fit beside the band's controls in either language. */}
                <TabsList variant="line" className="gap-0">
                  <TabsTrigger value="all" className="flex-none px-1.5">{t('inbox.filter.all', { count: items.length })}</TabsTrigger>
                  <TabsTrigger value="clarifications" className="flex-none px-1.5">{t('inbox.filter.clarifications', { count: clarificationCount })}</TabsTrigger>
                  <TabsTrigger value="proposals" className="flex-none px-1.5">{t('inbox.filter.proposals', { count: proposalCount })}</TabsTrigger>
                </TabsList>
              </Tabs>
            </SurfaceBand>
            <PaletteProvider value={palette}>
              <ul ref={listRef} aria-keyshortcuts="j k" className="flex-1 overflow-y-auto scrollbar-thin">
                {groups.map(group => (
                  <Fragment key={group.key}>
                    <RunGroupHeader group={group} runs={runsById} stages={coverage.data?.stages ?? []} />
                    {group.items.map(item => (
                      <InboxRow
                        key={item.id}
                        item={item}
                        placement={placements.get(item.id) ?? NO_PLACEMENT}
                        viewerId={me?.id}
                        runAt={group.key === NO_RUN ? undefined : describeRun(group, runsById).at}
                        active={item.id === selectedId}
                        onSelect={() => select(item.id)}
                      />
                    ))}
                  </Fragment>
                ))}
              </ul>
            </PaletteProvider>
            {waitingOnClarify > 0 && (
              // Answering a standing question changes nothing on its own.
              // The step that reads answered ones has to be run,
              // and somebody who just worked a queue is who needs telling.
              <p className="shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground">
                {t('inbox.answeredWaiting', { count: waitingOnClarify })}
              </p>
            )}
          </>
        )}
      >
        {receipt && <ReceiptStrip receipt={receipt} onDismiss={() => setReceipt(null)} />}
        {selected === null
          ? (
              <div className="flex flex-1 items-center justify-center">
                <EmptyState
                  icon={InboxIcon}
                  title={t('inbox.emptyTitle')}
                  description={t('inbox.emptyDescription')}
                />
              </div>
            )
          : (
              <ItemDetail
                key={selected.id}
                workspaceId={workspaceId}
                item={selected}
                onComplete={() => setSelectedId(null)}
                onSettled={continueRun}
                onReceipt={setReceipt}
                proposalView={proposalView}
                onProposalViewChange={setProposalView}
              />
            )}
      </SurfaceLayout>
    </div>
  )
}

/** Whether a key press is someone typing, which a list shortcut must never take. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('[role="dialog"], [role="menu"]') !== null
}

function matchesFilter(item: Item, filter: Exclude<KindFilter, 'all'>): boolean {
  return filter === 'clarifications'
    ? item.kind === 'parked' || item.kind === 'question'
    : item.kind === 'proposal'
}

/**
 * One waiting item, the thing to decide, with the run that raised it folded underneath.
 *
 * Keyed by the item, so which question is open belongs to the item, rather than to the pane.
 * The decision is the one primary view.
 * The run's reasoning and its full record answer why, which a reviewer opens when the decision alone does not settle it,
 * so they sit in a disclosure under the record rather than as a second row of tabs above it.
 */
function ItemDetail({ workspaceId, item, onComplete, onSettled, onReceipt, proposalView, onProposalViewChange }: {
  workspaceId: string
  item: Item
  onComplete: () => void
  onSettled: (ticket: Clarification) => void
  onReceipt: (receipt: HandoffReceipt) => void
  proposalView: PreviewView
  onProposalViewChange: (next: PreviewView) => void
}) {
  const { t } = useTranslation()
  // Which of a parked run's questions is open.
  // The run is one item, so moving between its questions, must not move the reader off it.
  const [questionId, setQuestionId] = useState<string | null>(null)
  // A running item and a parked one are keyed by the run itself.
  // Everything else names the run that produced it.
  const runId = item.kind === 'running' || item.kind === 'parked' ? item.id : item.record.skillRunId

  const openQuestion = item.kind === 'parked'
    ? item.questions.find(question => question.id === questionId) ?? item.questions[0]!
    : item.kind === 'question' ? item.record : null

  if (item.kind === 'running') {
    // Nothing to decide yet, so what the run is doing is the view, and its record folds under it.
    return (
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <RunBlocks workspaceId={workspaceId} runId={runId} />
        <div className="px-4 py-4">
          <RunDisclosure workspaceId={workspaceId} runId={runId} reasoning={false} />
        </div>
      </div>
    )
  }

  const runRecord = runId ? <RunDisclosure workspaceId={workspaceId} runId={runId} reasoning /> : undefined

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {item.kind === 'parked' && item.questions.length > 1 && (
        // One run, several doubts.
        // They are answered together, so they share an item,
        // and this is how a reader moves between them, without losing their place in the queue.
        <div className="flex shrink-0 flex-wrap gap-1 border-b border-border px-4 py-2">
          {item.questions.map((question, index) => (
            <Button
              key={question.id}
              size="xs"
              variant={question.id === openQuestion?.id ? 'secondary' : 'ghost'}
              className="text-xs"
              aria-pressed={question.id === openQuestion?.id}
              onClick={() => setQuestionId(question.id)}
            >
              {t('inbox.questionIndex', { index: index + 1 })}
            </Button>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {openQuestion
          ? (
              <ClarificationDetail
                key={openQuestion.id}
                workspaceId={workspaceId}
                ticket={openQuestion}
                onComplete={item.kind === 'parked' && item.questions.length > 1 ? () => {} : onComplete}
                onSettled={onSettled}
                onReceipt={onReceipt}
                runRecord={runRecord}
              />
            )
          : item.kind === 'proposal'
            ? (
                <ProposalDetail
                  workspaceId={workspaceId}
                  proposal={item.record}
                  onComplete={onComplete}
                  onReceipt={onReceipt}
                  previewView={proposalView}
                  onPreviewViewChange={onProposalViewChange}
                  runRecord={runRecord}
                />
              )
            : null}
      </div>
    </div>
  )
}

/**
 * The run behind an item, folded: its reasoning and its full record, each opened on demand.
 * Both are read from the same stream, which is loaded only once one is opened.
 */
function RunDisclosure({ workspaceId, runId, reasoning }: {
  workspaceId: string
  runId: string | undefined
  /** False where the reasoning is already the view above, so it is not offered twice. */
  reasoning: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'reasoning' | 'transcript' | null>(null)
  const run = useRun(workspaceId, runId ?? null)
  const events = run?.events.length ?? 0

  useEffect(() => {
    if (runId && open)
      runStore.loadRun(workspaceId, runId, 'inbox')
  }, [workspaceId, runId, open])

  if (!runId)
    return null
  const toggle = (which: 'reasoning' | 'transcript'): void => setOpen(current => current === which ? null : which)

  return (
    <section className="space-y-1 border-t border-border pt-3">
      {reasoning && (
        <Disclosure label={t('inbox.view.reasoning')} open={open === 'reasoning'} onToggle={() => toggle('reasoning')}>
          <div className="overflow-hidden rounded-md border border-border bg-card [&>section]:border-b-0">
            <RunBlocks workspaceId={workspaceId} runId={runId} hideHeading />
          </div>
        </Disclosure>
      )}
      <Disclosure
        label={t('ask.view.transcript')}
        meta={events > 0 ? String(events) : undefined}
        open={open === 'transcript'}
        onToggle={() => toggle('transcript')}
      >
        {/* A transcript scrolls itself, so it gets a box of its own rather than stretching the column. */}
        <div className="flex h-[28rem] flex-col overflow-hidden rounded-md border border-border bg-card">
          <RunTranscript workspaceId={workspaceId} runId={runId} />
        </div>
      </Disclosure>
    </section>
  )
}

function Disclosure({ label, meta, open, onToggle, children }: {
  label: string
  meta?: string | undefined
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-9 w-full items-center gap-2 rounded-md text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        {label}
        {meta && <span className="font-normal">{meta}</span>}
      </button>
      {open && <div className="mt-1">{children}</div>}
    </div>
  )
}

/**
 * The run each item came from, so a queue reads as what each run left behind rather than one long column.
 * An item with no run recorded groups by the step that raised it, and one with neither keys to a group of its own.
 */
function runKey(item: Item): string {
  if (item.kind === 'running' || item.kind === 'parked')
    return item.id
  // Without a run id, items the same step raised still belong together, though not to one run.
  return item.record.skillRunId ?? (item.record.generatedBy ? `step:${item.record.generatedBy}` : NO_RUN)
}

interface RunGroup {
  readonly key: string
  readonly items: readonly Item[]
}

/** Items grouped by run, in the order the queue already sorts them, so the first group is still the first thing waiting. */
function groupByRun(items: readonly Item[]): RunGroup[] {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const key = runKey(item)
    const list = groups.get(key)
    if (list)
      list.push(item)
    else
      groups.set(key, [item])
  }
  return [...groups.entries()].map(([key, list]) => ({ key, items: list }))
}

/** When a group's run started and which step it was, read from the run log, or from its items when the log has no entry. */
function describeRun(group: RunGroup, runs: ReadonlyMap<string, RunRecord>): { skillId: string | undefined, at: string | undefined } {
  const run = runs.get(group.key)
  if (run)
    return { skillId: run.skillId, at: run.startedAt }
  const first = group.items[0]!
  switch (first.kind) {
    case 'running':
      return { skillId: first.card.lastRun?.skillId, at: first.card.lastRun?.startedAt }
    case 'parked':
      return { skillId: first.questions[0]?.generatedBy, at: earliest(first.questions.map(question => question.generatedAt)) }
    case 'question':
    case 'proposal':
      return {
        skillId: first.record.generatedBy,
        at: earliest(group.items.map(item => item.kind === 'proposal' || item.kind === 'question' ? item.record.generatedAt : undefined)),
      }
    default: {
      const exhaustive: never = first
      throw new Error(`Unhandled inbox item: ${JSON.stringify(exhaustive)}`)
    }
  }
}

function earliest(times: readonly (string | undefined)[]): string | undefined {
  return times.filter((time): time is string => Boolean(time)).sort()[0]
}

/**
 * A run's heading in the queue: which step, when it started, and what it left.
 * What it left is said here once, so the rows under it need not each repeat their kind.
 */
function RunGroupHeader({ group, runs, stages }: {
  group: RunGroup
  runs: ReadonlyMap<string, RunRecord>
  stages: readonly CoverageStage[]
}) {
  const { t, i18n } = useTranslation()
  const { formatRelativeTime, formatDateTime } = useLocaleFormat()
  const { skillId, at } = group.key === NO_RUN ? { skillId: undefined, at: undefined } : describeRun(group, runs)
  const step = group.key === NO_RUN ? t('inbox.group.noRun') : nameStep(skillId, stages, i18n.language) ?? t('inbox.group.unknownStep')
  const clarifications = group.items.reduce((sum, item) => sum + (item.kind === 'parked' ? item.questions.length : item.kind === 'question' ? 1 : 0), 0)
  const proposals = group.items.filter(item => item.kind === 'proposal').length
  const running = group.items.some(item => item.kind === 'running')
  const left = [
    running ? t('inbox.kind.running') : null,
    clarifications > 0 ? t('inbox.group.clarifications', { count: clarifications }) : null,
    proposals > 0 ? t('inbox.group.proposals', { count: proposals }) : null,
  ].filter(Boolean).join(' · ')

  return (
    <li role="presentation" className="sticky top-0 z-10 flex items-baseline gap-1.5 border-b border-border bg-background px-4 pt-3 pb-1.5 text-xs">
      <span className="min-w-0 truncate font-medium text-muted-foreground">{step}</span>
      {at && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="shrink-0 text-2xs text-muted-foreground">{formatRelativeTime(at)}</span>
          </TooltipTrigger>
          <TooltipContent>{formatDateTime(at)}</TooltipContent>
        </Tooltip>
      )}
      <span className="ml-auto shrink-0 text-2xs text-muted-foreground">{left}</span>
    </li>
  )
}

function InboxRow({ item, active, onSelect, placement, viewerId, runAt }: {
  /** When the run that raised it started, for an item that carries no time of its own, as clarifications do not. */
  runAt?: string | undefined
  item: Item
  active: boolean
  onSelect: () => void
  /** Where the item lands on the map, for the type mark and region the row leads with. */
  placement: Placement
  /** Who is reading, so a row says whose it is only when it is not theirs. */
  viewerId: string | undefined
}) {
  const { t } = useTranslation()
  const { formatRelativeTime, formatDateTime } = useLocaleFormat()
  const described = describe(item)
  const title = described.title
  const at = described.at ?? runAt
  const raisedBy = originOf(item, viewerId, t('inbox.bySystem'))
  const region = placement.regions[0]
  const palette = usePaletteContext()

  return (
    <ListRow active={active} onClick={onSelect}>
      <div data-inbox-row={item.id} className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* Title first and its facts beneath, the shape every queue here shares.
            The kind is the group's to say, and every row here is waiting, so neither is repeated per row. */}
        <ListRowTitle {...(active ? { className: 'text-foreground' } : {})}>
          {/* A row is a button, so references read as their names rather than as tags. */}
          {title ? <ReferenceLabel text={title} /> : t('inbox.untitled')}
        </ListRowTitle>
        <ListRowMeta
          parts={[
            item.kind === 'running'
              ? (
                  <span key="running" className="flex shrink-0 items-center gap-1 font-medium text-info-ink">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    {t('inbox.kind.running')}
                  </span>
                )
              : region && (
                // Where it lands, led by its type's colour as the map draws it, with the type's name a hover away.
                <span key="region" className="flex min-w-0 items-center gap-1.5" title={[placement.leadType && palette.nodeLabel(placement.leadType), region.name].filter(Boolean).join(' · ')}>
                  {placement.leadType && <i aria-hidden className="h-[5px] w-3 shrink-0 rounded-full" style={{ background: palette.nodeColor(placement.leadType) }} />}
                  {/* The name as the map's cards set it, without the English gloss, which the hover keeps. */}
                  <span className="truncate">
                    {cardTitle(region.name)}
                    {placement.regions.length > 1 && ` ${t('inbox.moreRegions', { count: placement.regions.length - 1 })}`}
                  </span>
                </span>
              ),
            item.kind === 'parked' && item.questions.length > 1 && (
              <span key="count" className="shrink-0">{t('inbox.group.clarifications', { count: item.questions.length })}</span>
            ),
            raisedBy && <span key="by" className="shrink-0">{raisedBy}</span>,
            at && (
              // Relative, the way Build and History list their runs, with the exact time a hover away.
              <Tooltip key="at">
                <TooltipTrigger asChild>
                  <span className="shrink-0">{formatRelativeTime(at)}</span>
                </TooltipTrigger>
                <TooltipContent>{formatDateTime(at)}</TooltipContent>
              </Tooltip>
            ),
          ]}
        />
      </div>
    </ListRow>
  )
}

/**
 * Whose handoff this is, when it is not the reader's own.
 *
 * Their own is left unlabelled, since a name on every row would say nothing.
 * A service handoff belongs to the workspace rather than to anybody,
 * so it is named for what raised it rather than for a person.
 */
function originOf(item: Item, viewerId: string | undefined, systemLabel: string): string | undefined {
  const record = item.kind === 'proposal'
    ? item.record
    : item.kind === 'question'
      ? item.record
      : item.kind === 'parked' ? item.questions[0] : undefined
  if (!record)
    return undefined
  if (record.ownerKind === 'service')
    return systemLabel
  if (!viewerId || record.owner === viewerId)
    return undefined
  return record.ownerDisplayName ?? record.owner
}

function nameStep(skillId: string | undefined, stages: readonly CoverageStage[], locale: string): string | undefined {
  if (!skillId)
    return undefined
  const stage = stages.find(item => item.skillId === skillId)
  return stage?.label ? localize(stage.label, locale as Locale) : skillId
}

/**
 * What a row says about one handoff: a title, and when it arrived, which is what a reader scans a queue by.
 * A change is titled by its rationale's first sentence, the same title its detail carries.
 */
function describe(item: Item): { title: string, at: string | undefined } {
  switch (item.kind) {
    case 'running':
      return { title: item.card.name, at: item.card.lastRun?.startedAt }
    case 'parked':
      return {
        title: item.questions.map(question => questionExcerpt(question.question)).join(' · '),
        at: item.questions[0]?.generatedAt,
      }
    case 'question':
      return { title: questionExcerpt(item.record.question), at: item.record.generatedAt }
    case 'proposal':
      return { title: firstSentence(item.record.rationale), at: item.record.generatedAt }
    default: {
      const exhaustive: never = item
      throw new Error(`Unhandled inbox item: ${JSON.stringify(exhaustive)}`)
    }
  }
}
