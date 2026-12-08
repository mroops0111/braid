import type { CoverageBoard, CoverageCard, CoverageStage, GraphNode, Locale, NodeId, ProposalId } from '@braidhq/schema'
import type { ReactNode } from 'react'
import type { PipelineState } from './build/board'
import type { RegionIndex } from '@/components/graph/map/regions'
import { localize } from '@braidhq/schema'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronRight, ClipboardCheck, ExternalLink, FileText, Layers, MessageCircleQuestion, Network, Play } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionInputForm } from '@/components/ActionInputForm'
import { HintText } from '@/components/blocks/HintText'
import { RunBlocks } from '@/components/blocks/RunBlocks'
import { DetailFact, DetailPanel, SectionTitle } from '@/components/DetailPanel'
import { EmptyState } from '@/components/EmptyState'
import { unacknowledgedDrifts } from '@/components/graph/drift'
import { indexRegions, readHierarchy } from '@/components/graph/map/regions'
import { NodeTypeBadge } from '@/components/graph/NodeTypeBadge'
import { PaletteProvider, usePalette } from '@/components/graph/usePalette'
import { ListRow } from '@/components/ListRow'
import { RunTranscript } from '@/components/RunTranscript'
import { StatusBadge, statusDot, statusTone } from '@/components/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { TRANSCRIPT_VIEW } from '@/lib/blocks/audience'
import { summariseActivity } from '@/lib/blocks/runActivity'
import { useLocaleFormat } from '@/lib/i18n/datetime'
import { useBatchStatus, useCoverage, useModelSnapshot, useOntology, useSkills } from '@/lib/queries'
import { runStore } from '@/lib/runStore'
import { useGraphNavigation } from '@/lib/useGraphNavigation'
import { useRun } from '@/lib/useRun'
import { useTabNavigation } from '@/lib/useTabNavigation'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'
import { firstSentence, homeRegion, PIPELINE_GROUPS, pipelineState, regionsOf, runAllScope } from './build/board'

/** Where running the per-unit step is the answer, so the group offers it. */
const ACTIONABLE: ReadonlySet<PipelineState> = new Set<PipelineState>(['uncovered', 'sourceChanged', 'failed'])

/** The model as regions, read the way the map reads it, so a region named here is the one the map opens. */
interface Regions {
  readonly index: RegionIndex
  readonly byId: ReadonlyMap<NodeId, GraphNode>
}

function useRegions(workspaceId: string): Regions {
  const { data: snapshot } = useModelSnapshot(workspaceId)
  const { data: ontology } = useOntology(workspaceId)
  return useMemo(() => {
    const nodes = snapshot?.nodes ?? []
    const index = indexRegions(nodes, snapshot?.edges ?? [], readHierarchy(ontology?.nodeTypes ?? []))
    return { index, byId: new Map(nodes.map(node => [node.id, node])) }
  }, [snapshot, ontology])
}

type Grouping = 'state' | 'region'

/** One heading on the board and the documents under it. */
interface BoardGroup {
  readonly key: string
  readonly state?: PipelineState
  /** Set when grouped by region. Null is the group of documents whose nodes land in no region. */
  readonly region?: NodeId | null
  readonly cards: readonly CoverageCard[]
}

/**
 * Every source document, and what the model has made of it.
 *
 * The row is the document rather than the run,
 * because a reader opens this asking what the model still does not know, rather than what has executed.
 * A document read three times is still one row.
 *
 * Grouped rather than columned.
 * Nothing here is dragged, the states are derived, and two of them hold almost every document.
 * Lanes of equal width would spend most of the board on empty groups,
 * and force a second scroll axis to reach the ones that are not.
 *
 * The groups are the pipeline's states, which hold for any ontology.
 * Drift is not one of them: it rides on the rows and the ribbon, and the map is where it is read as a whole.
 * Grouping by region instead puts each document under the part of the domain it feeds most,
 * read from the ontology's declared container type the same way the map draws its regions.
 * The steps across the top are the ontology's own, read from what it declared,
 * so swapping one changes the pipeline here and nothing else.
 */
export function BuildPage({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation()
  const coverage = useCoverage(workspaceId)
  const { data: skillsData } = useSkills(workspaceId)
  const policy = useWorkspacePolicy(workspaceId)
  const navigation = useTabNavigation()
  const graph = useGraphNavigation()
  const palette = usePalette(workspaceId)
  const regions = useRegions(workspaceId)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [grouping, setGrouping] = useState<Grouping>('state')

  const board = coverage.data
  const cards = useMemo(() => board?.cards ?? [], [board])
  const selected = cards.find(card => keyOf(card) === selectedKey) ?? null
  const unitStage = board?.stages.find(stage => !stage.global)
  // Permission belongs to the skill, and the manifest records who may run it,
  // so a stage id on its own cannot answer the question.
  const mayRun = (skillId: string | undefined): boolean => {
    const manifest = (skillsData?.items ?? []).find(skill => skill.id === skillId)
    return manifest !== undefined && policy.can('skill.run', { skill: manifest.frontmatter, skillId: manifest.id })
  }
  const mayRunUnits = mayRun(unitStage?.skillId)
  const { data: activePlan } = useBatchStatus(workspaceId)
  // One build at a time, because the graph only accumulates.
  // The server refuses a second, so the surface stops offering one, rather than letting a person find out by error.
  // A batch that has not spawned its first run counts too, since it is about to.
  const busy = (board?.building ?? false)
    || activePlan?.status === 'running'
    || activePlan?.status === 'deriving'
  const [covering, setCovering] = useState<readonly CoverageCard[] | null>(null)

  // Only offered when the ontology declares regions, since without them every document would sit in one group.
  const canGroupByRegion = regions.index.regions.length > 0
  const byRegion = grouping === 'region' && canGroupByRegion

  const groups = useMemo<BoardGroup[]>(() => {
    if (!byRegion) {
      return PIPELINE_GROUPS
        .map(state => ({ key: state, state, cards: cards.filter(card => pipelineState(card) === state) }))
        .filter(group => group.cards.length > 0)
    }
    const buckets = new Map<NodeId | null, CoverageCard[]>()
    for (const card of cards) {
      const home = homeRegion(card.nodeIds, regions.index, regions.byId)
      const bucket = buckets.get(home)
      if (bucket)
        bucket.push(card)
      else
        buckets.set(home, [card])
    }
    // The largest regions first, and the documents that feed none last, since they are the ones the map cannot show.
    return [...buckets.entries()]
      .sort(([a, left], [b, right]) => (a === null) !== (b === null) ? (a === null ? 1 : -1) : right.length - left.length)
      .map(([region, members]) => ({ key: region ?? '', region, cards: members }))
  }, [byRegion, cards, regions])

  // Drift is read on the map, where it sits on the nodes that carry it.
  const driftNodeIds = useMemo(
    () => [...regions.byId.values()].filter(node => unacknowledgedDrifts(node).length > 0).map(node => node.id),
    [regions],
  )
  const driftDocuments = cards.filter(card => card.driftIssueIds.length > 0).length

  if (coverage.isLoading)
    return <div className="p-5 text-xs text-muted-foreground">{t('build.loading')}</div>

  if (cards.length === 0) {
    return (
      <EmptyState
        icon={FileText}
        title={t('build.emptyTitle')}
        description={t('build.emptyDescription')}
      />
    )
  }

  return (
    <PaletteProvider value={palette}>
      {/* The height context the groups scroll inside.
          Without it the list lays out at its content height, and the surface clips it with no way down.
          Relative, because below lg the detail pane lays over the board rather than squeezing it. */}
      <div className="relative flex h-full min-h-0">
        {/* Below md the steps stack and would leave the groups a sliver to scroll in,
            so the whole column scrolls there, and the steps go up and away with the rest. */}
        <div className="flex min-w-0 flex-1 flex-col scrollbar-thin max-md:overflow-y-auto">
          <StageStrip
            board={board!}
            workspaceId={workspaceId}
            canRun={skillId => mayRun(skillId) && !busy}
            busy={busy}
            onOpenInbox={() => navigation?.openInbox()}
          />
          <CoverageRibbon
            cards={cards}
            busy={busy}
            selectedKey={selectedKey}
            onSelect={setSelectedKey}
            driftDocuments={driftDocuments}
            tools={(
              <>
                {canGroupByRegion && (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-pressed={byRegion}
                    className={cn('max-md:h-9', byRegion && 'border-rule bg-accent text-accent-foreground')}
                    onClick={() => setGrouping(byRegion ? 'state' : 'region')}
                  >
                    <Layers />
                    {t('build.groupByRegion')}
                  </Button>
                )}
                {graph && driftNodeIds.length > 0 && (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="max-md:h-9"
                    onClick={() => graph.openDrift()}
                  >
                    {t('build.seeDriftOnMap')}
                    <ArrowRight />
                  </Button>
                )}
              </>
            )}
          />
          <div className="md:min-h-0 md:flex-1 scrollbar-thin md:overflow-y-auto">
            {groups.map(group => (
              <Group
                key={`${grouping}:${group.key}`}
                workspaceId={workspaceId}
                heading={group.state
                  ? <StatusBadge status={group.state} label={t(`build.state.${group.state}`)} className="max-w-full truncate" />
                  : <RegionHeading region={group.region ?? null} regions={regions} />}
                defaultOpen={group.state !== 'covered'}
                cards={group.cards}
                showState={byRegion}
                selectedKey={selectedKey}
                onSelect={setSelectedKey}
                {...(group.state && unitStage && mayRunUnits && !busy && ACTIONABLE.has(group.state) && runAllScope(group.cards).length > 0
                  ? {
                      runAll: {
                        label: t(group.state === 'uncovered' ? 'build.runGroup' : 'build.rerunGroup', { skill: stageLabel(unitStage, i18n.language) }),
                        onRun: () => setCovering(runAllScope(group.cards)),
                      },
                    }
                  : {})}
              />
            ))}
          </div>
        </div>
        {covering && (
          <CoverDialog
            workspaceId={workspaceId}
            cards={covering}
            stepLabel={stageLabel(unitStage, i18n.language)}
            onClose={() => setCovering(null)}
          />
        )}
        {selected && (
          <CardDetail
            key={keyOf(selected)}
            workspaceId={workspaceId}
            card={selected}
            stage={unitStage}
            stages={board?.stages ?? []}
            regions={regions}
            canRun={mayRunUnits && !busy}
            onClose={() => setSelectedKey(null)}
          />
        )}
      </div>
    </PaletteProvider>
  )
}

/**
 * A region group's heading, named as the map names the region.
 * No type mark, since every region is the ontology's one container type and the mark would repeat on each heading.
 */
function RegionHeading({ region, regions }: { region: NodeId | null, regions: Regions }) {
  const { t } = useTranslation()
  const node = region ? regions.byId.get(region) : undefined
  return (
    <span className="flex min-w-0 items-center">
      <span className="truncate text-xs font-medium text-foreground">{node?.name ?? t('build.noRegion')}</span>
    </span>
  )
}

/**
 * Covering a group, which is a batch.
 *
 * One plan rather than a loop of runs, because a loop has no order, no checkpoint, and nothing to resume from,
 * and forty documents would start forty subprocesses at once.
 * The plan is the same one a first bootstrap builds, scoped to these.
 *
 * Applying without review is what makes a bootstrap fast, and it is also what puts unreviewed work in the graph,
 * so it is asked here rather than assumed either way.
 */
function CoverDialog({ workspaceId, cards, stepLabel, onClose }: {
  workspaceId: string
  cards: readonly CoverageCard[]
  /** The step as the ontology names it, since a skill id in a sentence is plumbing. */
  stepLabel: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [autoApply, setAutoApply] = useState(false)

  const start = useMutation({
    mutationFn: () => api.startBatch(workspaceId, autoApply, cards.map(card => card.path)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['workspaces', workspaceId], refetchType: 'active' })
      onClose()
    },
  })

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('build.cover.title', { count: cards.length })}</DialogTitle>
          <DialogDescription>{t('build.cover.description', { skill: stepLabel })}</DialogDescription>
        </DialogHeader>
        <label className="flex items-start gap-2 rounded-md border border-border p-3 text-xs">
          <input
            type="checkbox"
            checked={autoApply}
            onChange={event => setAutoApply(event.target.checked)}
            className="mt-0.5 size-3.5 accent-primary"
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium text-foreground">{t('build.cover.autoApply')}</span>
            <span className="text-xs text-muted-foreground">{t('build.cover.autoApplyHint')}</span>
          </span>
        </label>
        {start.error !== null && (
          <p className="text-xs text-destructive">
            {start.error instanceof Error ? start.error.message : String(start.error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
          <Button size="sm" disabled={start.isPending} onClick={() => start.mutate()}>
            {start.isPending ? t('build.cover.starting') : t('build.cover.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * What to call a step, in the reader's language.
 *
 * A skill id is an address.
 * The ontology declares what its steps are called, and localises that the way it localises its node types,
 * so a board showing the id is showing plumbing.
 * Falls back to the id, which is at least true.
 */
function stageLabel(stage: CoverageStage | undefined, locale: string): string {
  if (!stage)
    return ''
  return stage.label ? localize(stage.label, locale as Locale) : stage.skillId
}

function keyOf(card: CoverageCard): string {
  return `${card.sourceId} ${card.path}`
}

/**
 * The ontology's own pipeline, and where each step stands.
 *
 * Two kinds of step sit here and they are marked apart.
 * A reader who cannot tell them apart cannot tell why only some carry a button.
 * A per-document step is run from a row or a group.
 * A graph-wide step is run from here, since it belongs to no document.
 *
 * Narrow on purpose, saying which steps exist and what each is waiting on.
 * Not a canvas, because nobody edits the pipeline.
 */
function StageStrip({ board, workspaceId, canRun, busy, onOpenInbox }: {
  board: CoverageBoard
  workspaceId: string
  canRun: (skillId: string) => boolean
  busy: boolean
  onOpenInbox: () => void
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const inModel = board.cards.filter(card => card.nodeIds.length > 0).length
  const waiting = board.stages.reduce((sum, stage) => sum + stage.proposalIds.length + stage.clarificationIds.length, 0)
  const summary = board.stages
    .map(stage => stage.global ? stageLabel(stage, i18n.language) : `${stageLabel(stage, i18n.language)} ${inModel} / ${board.cards.length}`)
    .join(' · ')

  return (
    <header className="shrink-0 bg-secondary">
      {/* Below md the stacked steps would take a phone's whole first screen before a single document shows,
          so they fold into one line naming each step, and a tap opens them. */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2 border-b border-border px-4 py-2 text-left md:hidden"
      >
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
        <span className="min-w-0 flex-1 truncate text-xs text-foreground">{summary}</span>
        {waiting > 0 && (
          <span className={cn('shrink-0 rounded-md border px-1.5 py-0.5 text-2xs font-medium', statusTone('awaitingDecision'))}>
            {t('build.stageWaiting', { count: waiting })}
          </span>
        )}
      </button>
      {/* Side by side from md, where each step keeps a readable width.
          Below it the steps stack, since three cells across a phone would crush their labels and hide their buttons. */}
      <div className={cn('flex flex-col md:flex-row md:items-stretch', !open && 'max-md:hidden')}>
        {board.stages.map(stage => (
          <StageCell
            key={stage.skillId}
            stage={stage}
            workspaceId={workspaceId}
            canRun={canRun(stage.skillId)}
            busy={busy}
            onOpenInbox={onOpenInbox}
            standing={stage.global ? undefined : t('build.coveredOf', { done: inModel, total: board.cards.length })}
          />
        ))}
      </div>
    </header>
  )
}

/**
 * One step, and the reason to press it now.
 *
 * The reason is a fact the server already holds, never a prompt to guess at,
 * such as how many answers are queued or when the step last ran.
 * A step with no reason is still shown, because a pipeline missing a stage reads as a broken pipeline.
 */
function StageCell({ stage, workspaceId, canRun, busy, onOpenInbox, standing }: {
  stage: CoverageStage
  workspaceId: string
  canRun: boolean
  busy: boolean
  onOpenInbox: () => void
  standing?: string | undefined
}) {
  const { t, i18n } = useTranslation()
  const { formatRelativeTime } = useLocaleFormat()
  const [asking, setAsking] = useState(false)
  const { data: skills } = useSkills(workspaceId)
  // Read from the manifest rather than from the coverage projection,
  // which describes what a step has done and not what it asks for first.
  const inputs = skills?.items.find(skill => skill.id === stage.skillId)?.frontmatter.braid.inputs ?? []
  const waiting = stage.proposalIds.length + stage.clarificationIds.length
  // Nothing answered means the run would read an empty queue,
  // and cost a subprocess to say so, so the button goes flat rather than eager.
  const idle = stage.readsAnswered && stage.answeredIds.length === 0

  const reason = standing
    ?? (stage.readsAnswered
      ? (idle ? t('build.stage.noneAnswered') : t('build.stage.answeredWaiting', { count: stage.answeredIds.length }))
      : stage.lastRun
        ? t('build.stage.lastRunAt', { when: formatRelativeTime(stage.lastRun.startedAt) })
        : t('build.stage.neverRun'))

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 border-b border-border px-4 py-2.5 last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0">
      <div className="flex items-baseline gap-2">
        <HintText hint={t(stage.global ? 'build.stage.graphWideHint' : 'build.stage.perDocumentHint')} className="shrink-0">
          {/* The badge is its own box, which a hint's dotted underline does not reach into, so it carries the mark itself. */}
          <Badge variant="outline" className={cn('text-2xs underline decoration-dotted underline-offset-2', stage.global ? 'border-primary/40 text-primary' : 'text-muted-foreground')}>
            {t(stage.global ? 'build.stage.graphWide' : 'build.stage.perDocument')}
          </Badge>
        </HintText>
        <span className="truncate text-xs font-medium text-foreground">{stageLabel(stage, i18n.language)}</span>
      </div>
      {/* The status is kept whole, since a cut one such as "ran 3 months ago" loses the part that says what happened.
          When the step's buttons do not fit beside it, they wrap under it instead. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="max-w-full shrink-0 grow text-xs text-muted-foreground [overflow-wrap:anywhere]">{reason}</span>
        {waiting > 0 && (
          // Drawn at a badge's own height, with a touch pointer's 36px target added around it invisibly.
          <button
            type="button"
            onClick={onOpenInbox}
            className={cn('relative shrink-0 rounded-md border px-1.5 py-0.5 text-2xs font-medium pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-9 pointer-coarse:before:-translate-y-1/2', statusTone('awaitingDecision'))}
          >
            {t('build.stageWaiting', { count: waiting })}
          </button>
        )}
        {stage.global && canRun && (
          <>
            <Button
              size="xs"
              variant="outline"
              disabled={idle || busy}
              className="shrink-0 max-md:h-9"
              onClick={() => (inputs.length > 0
                ? setAsking(true)
                : void runStore.startUnit({ workspaceId, skillId: stage.skillId, unitPath: '' }))}
            >
              <Play />
              {t('build.runGlobal')}
            </Button>
            {/* A step that declares inputs is asking something before it runs,
                and pressing past the question would answer it with silence.
                The form is the skill's own declaration, rendered by the same
                component the skill list has always used for it. */}
            <Dialog open={asking} onOpenChange={setAsking}>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>{stageLabel(stage, i18n.language)}</DialogTitle>
                  {stage.summary && <DialogDescription>{stage.summary}</DialogDescription>}
                </DialogHeader>
                <ActionInputForm
                  workspaceId={workspaceId}
                  inputs={inputs}
                  disabled={busy}
                  submitLabel={t('build.runGlobal')}
                  onSubmit={(runs) => {
                    setAsking(false)
                    for (const run of runs)
                      void runStore.startUnit({ workspaceId, skillId: stage.skillId, unitPath: '', args: run.args })
                  }}
                />
              </DialogContent>
            </Dialog>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Every document at once, one segment each.
 *
 * The corpus is the thing being digested, and a count says how far along that is without ever showing its shape.
 * This shows the shape in one line, the only place a running batch is watched moving rather than reported on.
 *
 * A segment's colour is its pipeline state and nothing else.
 * Drift is a thin signal tick above the segment, laid over rather than mixed in,
 * because a document carrying drift is still read, still in the model, and still where the pipeline left it.
 */
function CoverageRibbon({ cards, busy, selectedKey, onSelect, driftDocuments, tools }: {
  cards: readonly CoverageCard[]
  busy: boolean
  selectedKey: string | null
  onSelect: (key: string) => void
  driftDocuments: number
  /** The board's own controls, set on the ribbon's legend line so the board has one header. */
  tools: ReactNode
}) {
  const { t } = useTranslation()
  const ordered = useMemo(
    () => [...cards].sort((a, b) => PIPELINE_GROUPS.indexOf(pipelineState(a)) - PIPELINE_GROUPS.indexOf(pipelineState(b))),
    [cards],
  )

  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-secondary px-4 py-2.5">
      <div className="flex min-w-0 gap-px">
        {ordered.map((card) => {
          const state = pipelineState(card)
          const drift = card.driftIssueIds.length
          const label = [card.name, t(`build.state.${state}`), ...(drift > 0 ? [t('build.drifts', { count: drift })] : [])].join(' · ')
          return (
            <button
              key={keyOf(card)}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => onSelect(keyOf(card))}
              className="group flex min-w-0 flex-1 flex-col gap-px"
            >
              <span aria-hidden className={cn('h-1 w-full rounded-xs', drift > 0 && 'bg-signal')} />
              <span
                aria-hidden
                className={cn(
                  'h-3.5 w-full rounded-xs transition-opacity duration-150 group-hover:opacity-70',
                  statusDot(state),
                  state === 'running' && 'animate-pulse',
                  keyOf(card) === selectedKey && 'ring-1 ring-foreground',
                )}
              />
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="text-2xs text-muted-foreground">
          {busy ? t('build.busy') : t('build.documents', { count: cards.length })}
        </span>
        {driftDocuments > 0 && (
          <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span aria-hidden className="h-1 w-3 shrink-0 rounded-xs bg-signal ring-1 ring-signal-border" />
            {t('build.driftDocuments', { count: driftDocuments })}
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">{tools}</span>
      </div>
    </div>
  )
}

/**
 * One group, and the documents in it.
 *
 * Grouped by state, the heading wears the state's badge, the same one the detail pane and every other surface give that status,
 * so the board reads as a map keyed in one legend.
 * It carries the colour so the rows do not have to, and it is where a bulk action belongs,
 * because covering a group is one batch rather than a row of buttons.
 * Grouped by region, the heading names the region and each row carries its own state as a dot instead.
 * Settled documents start folded, since a reader opens this to find what is still asking for something.
 */
function Group({ workspaceId, heading, defaultOpen, cards, showState, selectedKey, onSelect, runAll }: {
  workspaceId: string
  heading: ReactNode
  defaultOpen: boolean
  cards: readonly CoverageCard[]
  showState: boolean
  selectedKey: string | null
  onSelect: (key: string) => void
  runAll?: { label: string, onRun: () => void } | undefined
}) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <section>
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-card px-4 py-0.5">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-h-9 min-w-0 items-center gap-2 rounded-md text-left"
        >
          <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
          <h2 className="min-w-0">{heading}</h2>
          <span className="text-2xs text-muted-foreground">{cards.length}</span>
        </button>
        {runAll && (
          // A batch run is the costliest action on the page, so it is offered plainly rather than as the loudest button.
          <Button size="xs" variant="outline" className="ml-auto max-md:h-9" onClick={runAll.onRun}>
            <Play />
            {runAll.label}
          </Button>
        )}
      </header>
      {open && (
        <ul>
          {cards.map(card => (
            <Row
              key={keyOf(card)}
              workspaceId={workspaceId}
              card={card}
              showState={showState}
              active={keyOf(card) === selectedKey}
              onClick={() => onSelect(keyOf(card))}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * What the run on this row is doing, while it is doing it.
 *
 * A spinner says only that something is happening.
 * The stream has carried the work the whole time, so the row says which file is being read and how much has come back,
 * and a reader can tell a working run from a stuck one without opening it.
 *
 * Only ever one of these on screen, since one build runs at a time.
 */
function LiveLine({ workspaceId, runId }: { workspaceId: string, runId: string }) {
  const { t } = useTranslation()
  const run = useRun(workspaceId, runId)

  useEffect(() => {
    runStore.loadRun(workspaceId, runId, 'build')
  }, [workspaceId, runId])

  const activity = summariseActivity(run?.events ?? [])
  const reads = activity.toolCalls + activity.graphQueries

  return (
    <span className="flex items-baseline gap-2">
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {activity.narration ?? t('build.starting')}
      </span>
      {(reads > 0 || activity.blocks > 0) && (
        <span className="shrink-0 text-2xs text-muted-foreground">
          {t('build.liveCounts', { reads, blocks: activity.blocks })}
        </span>
      )}
    </span>
  )
}

const BARE_EXIT = /^Run exited with code \d+\.?$/

/**
 * Why the last run on this row failed, in its first sentence.
 *
 * The run already carries its error, so the row says it rather than sending a reader into the transcript to tell one failure from another.
 * Until the run has loaded, or when it ended with no message, the exit code is the reason on hand.
 */
function FailLine({ workspaceId, runId, exitCode }: { workspaceId: string, runId: string, exitCode: number | undefined }) {
  const { t } = useTranslation()
  const run = useRun(workspaceId, runId)

  useEffect(() => {
    runStore.loadRun(workspaceId, runId, 'build')
  }, [workspaceId, runId])

  // The runner's own message for a bare exit says no more than the code on the card, and says it in English only.
  const said = run?.error && !BARE_EXIT.test(run.error) ? firstSentence(run.error) : ''
  const reason = said || (exitCode !== undefined ? t('build.exitCode', { code: exitCode }) : '')
  if (!reason)
    return null
  return <span className="line-clamp-2 text-xs text-danger-ink [overflow-wrap:anywhere]">{reason}</span>
}

/**
 * One document, at the width of the surface.
 *
 * A row states what is true of it and nothing else.
 * What to do about it lives on the group heading, where it is one batch,
 * or in the detail pane, where there is room to say what it would mean.
 *
 * One line, until a run is reading it.
 * The counts sit right so the eye can run down them, and the two that nearly every document has are given fixed widths,
 * so that column holds still while the rest varies.
 * Below md there is no room for a column beside the name, so the counts drop under it and lose their fixed widths,
 * which would only leave gaps there.
 *
 * Each count wears its own family, so the eye finds what is waiting without reading every row.
 * Drift is the map's drift mark, a signal dot, since yellow text would not be legible.
 */
function Row({ workspaceId, card, showState, active, onClick }: {
  workspaceId: string
  card: CoverageCard
  /** Set when the group heading names a region, so the row has to say its own state. */
  showState: boolean
  active: boolean
  onClick: () => void
}) {
  const { t } = useTranslation()
  const { formatRelativeTimeShort } = useLocaleFormat()
  const state = pipelineState(card)

  return (
    <ListRow active={active} onClick={onClick} className="flex-col gap-1">
      <span className="flex w-full flex-col gap-1 md:flex-row md:items-center md:gap-3">
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          {showState && (
            <span role="img" aria-label={t(`build.state.${state}`)} className={cn('size-2 shrink-0 translate-y-px rounded-full', statusDot(state))} />
          )}
          <span className="min-w-0 flex-1 break-words text-xs leading-snug text-foreground max-md:line-clamp-2 md:truncate">{card.name}</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 whitespace-nowrap text-2xs text-muted-foreground md:shrink-0 md:flex-nowrap">
          <span className="truncate font-mono md:w-24 md:text-right">{card.sourceId}</span>
          {/* One fixed slot for what is waiting, drawn even when empty from md up,
              so a row with drift or questions does not push its source column out of line with the rest. */}
          <span className="flex items-center gap-x-3 max-md:flex-wrap max-md:empty:hidden md:w-48 md:justify-end">
            {card.driftIssueIds.length > 0 && (
              <span className="inline-flex items-center gap-1 text-foreground">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal ring-1 ring-signal-border" />
                {t('build.drifts', { count: card.driftIssueIds.length })}
              </span>
            )}
            {card.proposalIds.length > 0 && <span className="text-attention-ink">{t('build.proposals', { count: card.proposalIds.length })}</span>}
            {card.clarificationIds.length > 0 && <span className="text-attention-ink">{t('build.questions', { count: card.clarificationIds.length })}</span>}
          </span>
          <span className="max-md:empty:hidden md:w-16 md:text-right">
            {card.nodeIds.length > 0 ? t('build.nodes', { count: card.nodeIds.length }) : ''}
          </span>
          <span className="max-md:empty:hidden md:w-16 md:text-right">
            {card.lastRun ? formatRelativeTimeShort(card.lastRun.startedAt) : ''}
          </span>
        </span>
      </span>
      {state === 'running' && card.lastRun && (
        <LiveLine workspaceId={workspaceId} runId={card.lastRun.runId} />
      )}
      {state === 'failed' && card.lastRun && (
        <FailLine workspaceId={workspaceId} runId={card.lastRun.runId} exitCode={card.lastRun.exitCode} />
      )}
    </ListRow>
  )
}

/**
 * One document's standing, and the record of how it got there.
 *
 * Facts and links rather than a second review pane.
 * Deciding on a change is the Inbox's act and it has the room for it, so what waits here is named and pointed at.
 * What this pane adds is the document's own slice of the graph,
 * and the run that last read it, the two things with no other home.
 */
function CardDetail({ workspaceId, card, stage, stages, regions, canRun, onClose }: {
  workspaceId: string
  card: CoverageCard
  stage: CoverageStage | undefined
  stages: readonly CoverageStage[]
  regions: Regions
  canRun: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { formatRelativeTime } = useLocaleFormat()
  const navigation = useTabNavigation()
  const graph = useGraphNavigation()
  const [view, setView] = useState<'facts' | 'reasoning' | typeof TRANSCRIPT_VIEW>('facts')
  const run = useRun(workspaceId, card.lastRun?.runId ?? null)
  const events = run?.events ?? []
  // Worth a line only where the ontology has more than one per-document step.
  // With one, it says the same thing on every card, which is nothing.
  const showStage = stages.filter(item => !item.global).length > 1
  const waiting = card.proposalIds.length + card.clarificationIds.length
  const state = pipelineState(card)
  const fed = useMemo(() => regionsOf(card.nodeIds, regions.index, regions.byId), [card.nodeIds, regions])

  // Esc puts the pane away, after any dialog or menu open above it has taken its own Esc.
  // Those are still mounted when the key reaches the window, so their presence says the key was theirs.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]'))
        return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    // Beside the board from lg.
    // Between md and lg it lays over the board from the right, so opening it never squeezes the rows,
    // and below md it takes the full width, with its close control as the way back.
    <aside className="z-20 flex w-96 shrink-0 flex-col border-l-[3px] border-rule bg-card max-xl:absolute max-xl:inset-y-0 max-xl:right-0 max-xl:shadow-xl max-md:w-full max-md:border-l-0">
      <DetailPanel
        title={card.name}
        onClose={onClose}
        badges={<StatusBadge status={state} label={t(`build.state.${state}`)} />}
        subtitle={<SourceLink workspaceId={workspaceId} card={card} />}
        {...(stage && canRun
          ? {
              actions: (
                // Outlined, since running it again re-reads the whole document and is the costliest thing on the pane.
                // A document never read keeps the filled button, because reading it is plainly the next step.
                <Button
                  size="sm"
                  variant={state === 'uncovered' ? 'default' : 'outline'}
                  onClick={() => void runStore.startUnit({ workspaceId, skillId: stage.skillId, unitPath: card.path })}
                >
                  <Play />
                  {t(state === 'uncovered' ? 'build.runUnit' : 'build.rerunUnit', { skill: stageLabel(stage, language) })}
                </Button>
              ),
            }
          : {})}
        views={(
          <Tabs value={view} onValueChange={next => setView(next as typeof view)}>
            <TabsList variant="line">
              <TabsTrigger value="facts">{t('build.view.facts')}</TabsTrigger>
              <TabsTrigger value="reasoning">{t('build.view.reasoning')}</TabsTrigger>
              <TabsTrigger value={TRANSCRIPT_VIEW} className="gap-1.5">
                {t('ask.view.transcript')}
                {events.length > 0 && <span className="text-muted-foreground">{events.length}</span>}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      >
        {view === TRANSCRIPT_VIEW
          ? (
              <RunTranscript workspaceId={workspaceId} runId={card.lastRun?.runId} />
            )
          : view === 'reasoning'
            ? (
                <RunBlocks
                  workspaceId={workspaceId}
                  runId={card.lastRun?.runId}
                  {...(card.nodeIds.length === 0
                    ? { heading: t('build.lastReading'), note: t('build.lastReadingNote') }
                    : {})}
                />
              )
            : (
                <>
                  {waiting > 0 && (
                    <section>
                      <SectionTitle>{t('build.waiting')}</SectionTitle>
                      <div className="mt-1 flex flex-col gap-0.5">
                        {card.proposalIds.map(proposalId => (
                          <button
                            key={proposalId}
                            type="button"
                            onClick={() => navigation?.focusProposal(proposalId as ProposalId)}
                            className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent"
                          >
                            <ClipboardCheck className="size-3.5 shrink-0 text-muted-foreground" />
                            <span className="flex-1 truncate text-xs text-foreground">{t('build.reviewChange')}</span>
                            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                          </button>
                        ))}
                        {card.clarificationIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => navigation?.openInbox()}
                            className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent"
                          >
                            <MessageCircleQuestion className="size-3.5 shrink-0 text-muted-foreground" />
                            <span className="flex-1 truncate text-xs text-foreground">
                              {t('build.answerQuestions', { count: card.clarificationIds.length })}
                            </span>
                            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                  <section>
                    <SectionTitle>{t('build.inModel')}</SectionTitle>
                    <div className="mt-1 flex flex-col gap-1.5">
                      {card.nodeIds.length === 0 && <DetailFact label={t('build.fact.nodes')} value="0" />}
                      {card.incorporatedSha && (
                        <DetailFact label={t('build.fact.incorporated')} value={<span className="font-mono">{card.incorporatedSha.slice(0, 12)}</span>} />
                      )}
                      {card.driftIssueIds.length > 0 && (
                        <p className="flex items-center gap-1.5 pt-0.5 text-xs text-foreground">
                          <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal ring-1 ring-signal-border" />
                          {t('build.driftHint', { count: card.driftIssueIds.length })}
                        </p>
                      )}
                    </div>
                    {fed.length > 0 && (
                      // Where in the domain this document lands, region by region, so its nodes read as a place rather than a count.
                      // Each opens the map at that region with this document's nodes marked.
                      <ul className="mt-2 flex flex-col gap-1">
                        {fed.map((entry) => {
                          const name = entry.region ? (regions.byId.get(entry.region)?.name ?? entry.region) : t('build.noRegion')
                          return (
                            <li key={entry.region ?? ''}>
                              <button
                                type="button"
                                onClick={() => graph?.focusNodes(entry.nodeIds, card.name)}
                                className="flex min-h-9 w-full flex-col gap-1 rounded-md border border-border px-2 py-1.5 text-left transition-colors hover:bg-accent"
                              >
                                <span className="flex w-full items-baseline gap-2">
                                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{name}</span>
                                  <span className="shrink-0 text-2xs text-muted-foreground">{t('build.nodes', { count: entry.nodeIds.length })}</span>
                                  <ArrowRight className="size-3.5 shrink-0 translate-y-0.5 self-center text-muted-foreground" />
                                </span>
                                <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                                  {entry.types.map(({ type, count }) => (
                                    <span key={type} className="inline-flex items-center gap-1">
                                      <NodeTypeBadge type={type} />
                                      <span className="text-2xs text-muted-foreground">{count}</span>
                                    </span>
                                  ))}
                                </span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    {card.nodeIds.length > 0 && (
                      // Opened on the graph surface rather than drawn here.
                      // A slice this size is unreadable in a side panel,
                      // and a node clicked inside one cannot show its detail.
                      <button
                        type="button"
                        onClick={() => graph?.focusNodes(card.nodeIds, card.name)}
                        className="mt-2 flex min-h-8 w-full items-center gap-2 rounded-md border border-border px-2 py-1.5 text-left transition-colors hover:bg-accent"
                      >
                        <Network className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="flex-1 truncate text-xs text-foreground">
                          {t('build.openInGraph', { count: card.nodeIds.length })}
                        </span>
                        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                      </button>
                    )}
                  </section>

                  <section>
                    <SectionTitle>{t('build.lastRead')}</SectionTitle>
                    <div className="mt-1 flex flex-col gap-1.5">
                      {card.lastRun
                        ? (
                            <DetailFact
                              label={t('build.fact.when')}
                              value={t(card.lastRun.exitCode === 0 || card.lastRun.exitCode === undefined ? 'build.fact.ranAt' : 'build.fact.failedAt', {
                                step: stageLabel(stages.find(item => item.skillId === card.lastRun!.skillId), language),
                                when: formatRelativeTime(card.lastRun.startedAt),
                              })}
                            />
                          )
                        : <p className="text-xs text-muted-foreground">{t('build.neverRead')}</p>}
                      {card.sha && <DetailFact label={t('build.fact.observed')} value={<span className="font-mono">{card.sha.slice(0, 12)}</span>} />}
                      {showStage && card.stage && (
                        <DetailFact label={t('build.fact.stage')} value={stageLabel(stages.find(item => item.skillId === card.stage), language)} />
                      )}
                    </div>
                  </section>
                </>
              )}
      </DetailPanel>
    </aside>
  )
}

/**
 * The document itself, wherever it actually lives.
 *
 * The loader knows its own host, so this asks rather than assembling a URL,
 * and a source with no host simply reads as a path.
 */
function SourceLink({ workspaceId, card }: { workspaceId: string, card: CoverageCard }) {
  const { data } = useQuery({
    queryKey: ['source-ref-url', workspaceId, card.sourceId, card.path],
    queryFn: () => api.resolveSourceRefUrl(workspaceId, card.sourceId, { uri: card.path }),
    staleTime: 5 * 60 * 1000,
  })
  const label = `${card.sourceId} / ${card.path}`
  if (!data?.url)
    return <>{label}</>
  return (
    <a
      href={data.url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-baseline gap-1 hover:text-foreground hover:underline"
    >
      {label}
      <ExternalLink className="size-3.5 shrink-0 translate-y-0.5" />
    </a>
  )
}
