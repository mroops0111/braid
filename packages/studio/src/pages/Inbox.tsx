import type { Clarification, CoverageStage, Locale, ProposalId, RunRecord } from '@braidhq/schema'
import type { Placement } from '@/components/handoff/placement'
import type { HandoffReceipt } from '@/components/handoff/receipt'
import type { InboxTab, Item, LinkedState } from '@/lib/inboxItems'
import { localize, MAX_PAGE_SIZE } from '@braidhq/schema'
import { Inbox as InboxIcon, Loader2 } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RunBlocks } from '@/components/blocks/RunBlocks'
import { EmptyState } from '@/components/EmptyState'
import { cardTitle } from '@/components/graph/map/layout'
import { useRegions } from '@/components/graph/map/useRegions'
import { PaletteProvider, usePalette, usePaletteContext } from '@/components/graph/usePalette'
import { ClarificationDetail, questionExcerpt } from '@/components/handoff/ClarificationDetail'
import { NO_PLACEMENT, placeClarification, placeProposal } from '@/components/handoff/placement'
import { type PreviewView, ProposalDetail } from '@/components/handoff/ProposalDetail'
import { ReceiptStrip } from '@/components/handoff/ReceiptStrip'
import { ListRow, ListRowMeta, ListRowTitle } from '@/components/ListRow'
import { PageSentinel } from '@/components/PageSentinel'
import { ReferenceLabel } from '@/components/references/ReferenceLabel'
import { RunTranscript } from '@/components/RunTranscript'
import { PageCount, SurfaceBand } from '@/components/SurfaceBand'
import { CollapseListButton, SurfaceLayout } from '@/components/SurfaceLayout'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { TRANSCRIPT_VIEW } from '@/lib/blocks/audience'
import { useLocaleFormat } from '@/lib/i18n'
import { buildItems, focusStep, pinFor } from '@/lib/inboxItems'
import { isInsideOverlay, isTypingTarget } from '@/lib/keyboard'
import { pageCountOf } from '@/lib/pagedList'
import { firstSentence } from '@/lib/prose'
import { useClarificationCount, useCoverage, useInbox, useMe, useProposal, useRuns, useWorkspaceMembers } from '@/lib/queries'
import { runStore } from '@/lib/runStore'
import { useRun } from '@/lib/useRun'
import { useWorkspacePolicy } from '@/policy'

/** The group key for items no run raised. */
const NO_RUN = '__no-run__'

export function InboxPage({ workspaceId, focusedProposalId, onFocusConsumed }: {
  workspaceId: string
  /** A proposal named from another surface, selected once and then let go. */
  focusedProposalId?: ProposalId | null
  onFocusConsumed?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [kind, setKind] = useState<InboxTab>('all')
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

  // Paged on the server, which also filters by kind, so a tab reads past its first page as the whole queue does.
  const queue = useInbox(workspaceId, kind, showAll)
  const { data: waitingOnClarify = 0 } = useClarificationCount(workspaceId, 'answered')
  const coverage = useCoverage(workspaceId)
  // A proposal linked from elsewhere may sit pages down, so it is fetched on its own and pinned until its page arrives.
  // Held past the link being consumed, or the pin would vanish the moment it was selected.
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  const focused = useProposal(workspaceId, focusedProposalId ?? pinnedId)
  // Only while it still waits, so a pinned proposal that was just applied leaves the queue like any other.
  const pinned = focused.data?.status === 'pending' ? focused.data : undefined
  const linked: LinkedState = pinned ? 'pending' : focused.data || focused.isError ? 'gone' : 'loading'
  const isLoading = queue.isLoading
  const queueCount = pageCountOf(queue)

  // Runs in flight are not waiting on anyone, so they lead the whole queue and are left out of either kind.
  const running = useMemo(
    () => kind === 'all' ? (coverage.data?.cards ?? []).filter(card => card.state === 'running') : [],
    [kind, coverage.data],
  )
  const items = useMemo<Item[]>(
    () => buildItems({ queue: queue.items, running, focused: pinFor(kind, pinned) }),
    [queue.items, running, kind, pinned],
  )
  const selected = items.find(item => item.id === selectedId) ?? null

  // A deep link outranks landing on the first item, and is consumed once,
  // so the reader is free to move on without being dragged back.
  useEffect(() => {
    if (!focusedProposalId)
      return
    const step = focusStep(kind, linked, items.some(item => item.id === focusedProposalId))
    if (step === 'show-all') {
      setKind('all')
    }
    else if (step === 'land') {
      setKind('all')
      setPinnedId(focusedProposalId)
      setSelectedId(focusedProposalId)
      onFocusConsumed?.()
    }
    else if (step === 'let-go') {
      onFocusConsumed?.()
    }
  }, [focusedProposalId, kind, linked, items, onFocusConsumed])

  // Land on something rather than an empty pane, and re-land after answering clears the current one.
  // Working a queue should not cost a click per item.
  // A deep link waiting to land wins, or the first item would take the selection in the same commit.
  const focusPending = focusedProposalId != null && items.some(item => item.id === focusedProposalId)
  useEffect(() => {
    if (selected || isLoading || items.length === 0 || focusPending)
      return
    setSelectedId(items[0]!.id)
  }, [selected, isLoading, items, focusPending])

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
      // Read with the same reach as the list, so a manager seeing everyone does not resume a run whose owner still has questions open.
      const remaining = await api.listClarification(workspaceId, { status: 'pending', skillRunId: runId, showAll, limit: MAX_PAGE_SIZE })
      const stillOpen = remaining.items.some(item => item.answerMode === 'resumes')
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
  }, [workspaceId, showAll])

  const palette = usePalette(workspaceId)
  const regions = useRegions(workspaceId)
  const runs = useRuns(workspaceId)
  const runsById = useMemo(() => new Map((runs.data?.items ?? []).map(run => [run.runId as string, run])), [runs.data])
  // Placed against the graph once per item, since a queue row and the detail both lead with where the change lands.
  const placements = useMemo(() => {
    const out = new Map<string, Placement>()
    if (!regions)
      return out
    for (const item of items) {
      if (item.kind === 'proposal')
        out.set(item.id, placeProposal(regions.snapshot, regions.index, item.record.operations, regions.hierarchy))
      else if (item.kind === 'question')
        out.set(item.id, placeClarification(regions.snapshot, regions.index, item.record))
      else if (item.kind === 'parked')
        out.set(item.id, placeClarification(regions.snapshot, regions.index, item.questions[0]!))
    }
    return out
  }, [items, regions])
  const groups = useMemo(() => groupByRun(items), [items])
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
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isKeyTaken(event.target))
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

  // Counted by the server across every page, so a tab says how much waits rather than how much has loaded.
  const counts = queue.first?.counts ?? { clarifications: 0, proposals: 0 }
  const clarificationCount = counts.clarifications
  const proposalCount = counts.proposals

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
              <Tabs value={kind} onValueChange={value => setKind(value as InboxTab)}>
                {/* Tight enough that the three filters and their counts fit beside the band's controls in either language. */}
                <TabsList variant="line" className="gap-0">
                  <TabsTrigger value="all" className="flex-none px-1.5">{t('inbox.filter.all', { count: clarificationCount + proposalCount + running.length })}</TabsTrigger>
                  <TabsTrigger value="clarifications" className="flex-none px-1.5">{t('inbox.filter.clarifications', { count: clarificationCount })}</TabsTrigger>
                  <TabsTrigger value="proposals" className="flex-none px-1.5">{t('inbox.filter.proposals', { count: proposalCount })}</TabsTrigger>
                </TabsList>
              </Tabs>
              {/* The tabs already give the total, so the band adds how much of it is in hand only while some is not. */}
              {queueCount && queueCount.loaded < queueCount.total && <PageCount {...queueCount} />}
            </SurfaceBand>
            <PaletteProvider value={palette}>
              <ul ref={listRef} aria-keyshortcuts="j k" className="flex-1 overflow-y-auto scrollbar-thin">
                {/* One flat queue, each row saying which step raised it, as Ask and History list theirs without headings. */}
                {groups.map(group => (
                  <Fragment key={group.key}>
                    {group.items.map(item => (
                      <InboxRow
                        key={item.id}
                        item={item}
                        step={stepOf(group, runsById, coverage.data?.stages ?? [], i18n.language)}
                        placement={placements.get(item.id) ?? NO_PLACEMENT}
                        viewerId={me?.id}
                        active={item.id === selectedId}
                        onSelect={() => select(item.id)}
                      />
                    ))}
                  </Fragment>
                ))}
                <li>
                  <PageSentinel list={queue} />
                </li>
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
                // Keyed by kind as well, since a run that stops to ask keeps its id, and its views change with it.
                key={`${selected.kind}:${selected.id}`}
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

/** Whether a key press belongs to someone typing, or to a dialog or menu that owns the keyboard, which a list shortcut must never take. */
function isKeyTaken(target: EventTarget | null): boolean {
  return isTypingTarget(target) || isInsideOverlay(target)
}

type DetailView = 'question' | 'change' | 'live' | 'basis' | typeof TRANSCRIPT_VIEW

/**
 * One waiting item, the thing to decide, with the run that raised it a tab away.
 *
 * Keyed by the item's kind and id, so which question is open belongs to the item, rather than to the pane.
 * The decision is the first view, with the run's basis and its transcript beside it, as Ask lays out an answer.
 * A running item has no decision yet, so it offers the run live and its transcript.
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
  // A running item has nothing to decide yet, so it opens on what the run is doing.
  const [view, setView] = useState<DetailView>(item.kind === 'running' ? 'live' : item.kind === 'proposal' ? 'change' : 'question')
  // A running item and a parked one are keyed by the run itself.
  // Everything else names the run that produced it.
  const runId = item.kind === 'running' || item.kind === 'parked' ? item.id : item.record.skillRunId
  const run = useRun(workspaceId, runId ?? null)
  const events = run?.events.length ?? 0

  useEffect(() => {
    if (runId)
      runStore.loadRun(workspaceId, runId, 'inbox')
  }, [workspaceId, runId])

  const openQuestion = item.kind === 'parked'
    ? item.questions.find(question => question.id === questionId) ?? item.questions[0]!
    : item.kind === 'question' ? item.record : null

  // The same control the Ask surface uses, in the same place: the record, its basis, and the run's transcript.
  // Tabs rather than folds under the record, because Ask reads its answer the same way, and a fold at the foot of a long record goes unseen.
  const viewToggle = (
    <Tabs value={view} onValueChange={value => setView(value as DetailView)}>
      <TabsList variant="line">
        {item.kind === 'running'
          ? <TabsTrigger value="live">{t('inbox.view.live')}</TabsTrigger>
          : (
              <>
                {item.kind === 'proposal'
                  ? <TabsTrigger value="change">{t('inbox.view.change')}</TabsTrigger>
                  : <TabsTrigger value="question">{t('inbox.view.question')}</TabsTrigger>}
                <TabsTrigger value="basis">{t('common.recordView.basis')}</TabsTrigger>
              </>
            )}
        <TabsTrigger value={TRANSCRIPT_VIEW} className="gap-1.5">
          {t('common.recordView.transcript')}
          {events > 0 && <span className="text-muted-foreground tabular-nums">{events}</span>}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {runId && <SurfaceBand className="px-4">{viewToggle}</SurfaceBand>}
      {item.kind === 'parked' && item.questions.length > 1 && view === 'question' && (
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
        {view === TRANSCRIPT_VIEW && runId
          ? <RunTranscript workspaceId={workspaceId} runId={runId} />
          : (view === 'basis' || view === 'live') && runId
              ? (
                  <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
                    <RunBlocks workspaceId={workspaceId} runId={runId} hideHeading />
                  </div>
                )
              : openQuestion
                ? (
                    <ClarificationDetail
                      key={openQuestion.id}
                      workspaceId={workspaceId}
                      ticket={openQuestion}
                      onComplete={item.kind === 'parked' && item.questions.length > 1 ? () => {} : onComplete}
                      onSettled={onSettled}
                      onReceipt={onReceipt}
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
                      />
                    )
                  : null}
      </div>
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

/** Which step of the pipeline raised a group's items, or nothing when no run is on record to name it. */
function stepOf(group: RunGroup, runs: ReadonlyMap<string, RunRecord>, stages: readonly CoverageStage[], language: string): string | undefined {
  if (group.key === NO_RUN)
    return undefined
  return nameStep(describeRun(group, runs).skillId, stages, language) ?? undefined
}

function InboxRow({ item, active, onSelect, placement, viewerId, step }: {
  /** The pipeline step that raised it, said on the row now that the queue has no run headings. */
  step: string | undefined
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
  // The item's own time only. A record filed before it carried one shows none, rather than a time borrowed from elsewhere.
  const { title, at } = describe(item)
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
            step && <span key="step" className="shrink-0">{step}</span>,
            item.kind === 'parked' && item.questions.length > 1 && (
              <span key="count" className="shrink-0">{t('inbox.group.clarifications', { count: item.questions.length })}</span>
            ),
            raisedBy && <span key="by" className="shrink-0">{raisedBy}</span>,
          ]}
          // Relative, the way Build and History list their runs, with the exact time a hover away.
          at={at && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>{formatRelativeTime(at)}</span>
              </TooltipTrigger>
              <TooltipContent>{formatDateTime(at)}</TooltipContent>
            </Tooltip>
          )}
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
