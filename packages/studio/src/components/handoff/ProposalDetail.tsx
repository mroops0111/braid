import type { GraphOperation, ModelSnapshot, Proposal, ProposalConflict, ValidationIssue } from '@braidhq/schema'
import type { UseMutationResult } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import type { PlacedNode, Placement } from './placement'
import type { ProposalChange } from './proposalChange'
import type { HandoffReceipt } from './receipt'
import type { TranslationKey } from '@/lib/i18n'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, GitCompare, Loader2, Maximize2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HintText } from '@/components/blocks/HintText'
import { EdgeDetailPanel } from '@/components/graph/EdgeDetailPanel'
import { narrowToChangesWithRemoved, useProposalGraphDataSource, withRemoved } from '@/components/graph/GraphDataSource'
import { FocusToggle } from '@/components/graph/GraphToolbar'
import { SubgraphMap } from '@/components/graph/map/SubgraphMap'
import { useRegions } from '@/components/graph/map/useRegions'
import { focusSlice } from '@/components/graph/neighborhood'
import { NodeDetailPanel } from '@/components/graph/NodeDetailPanel'
import { NODE_DETAIL_ASIDE_WIDTH, OVERLAY_ASIDE_CLASS } from '@/components/graph/styleTokens'
import { useFocusedSelection } from '@/components/graph/useFocusedSelection'
import { useNodeNeighbors } from '@/components/graph/useNodeNeighbors'
import { PaletteProvider, usePalette } from '@/components/graph/usePalette'
import { NodeReferenceTag } from '@/components/references/ReferenceTag'
import { ReferenceText } from '@/components/references/ReferenceText'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { firstSentence } from '@/lib/prose'
import { queryKeys, useModelSnapshot, useProposalMerge, useProposalValidation, useSkills } from '@/lib/queries'
import { useControllableState } from '@/lib/useControllableState'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'
import { ConflictPanel, resolutionsFor, useConflictChoices } from './ConflictPanel'
import { NO_PLACEMENT, placeProposal } from './placement'
import { changeTarget, describeProposalChange } from './proposalChange'
import { isDriftIssue, IssueList, IssueMarks, ProposalChangeList } from './ProposalChangeList'

const EMPTY_SNAPSHOT: ModelSnapshot = { nodes: [], edges: [] }
const NO_ISSUES: readonly ValidationIssue[] = []
const NO_CONFLICTS: readonly ProposalConflict[] = []
const NO_IDS: ReadonlySet<string> = new Set()
/** How many regions a header or a sentence names before it counts the rest. */
const REGIONS_NAMED = 2
/** Tailwind's `md`, from where the detail drawer covers only the map's right edge rather than all of it. */
const MD_QUERY = '(min-width: 768px)'

export function ProposalDetail({
  workspaceId,
  proposal,
  onComplete,
  onReceipt,
  previewView,
  onPreviewViewChange,
}: {
  workspaceId: string
  proposal: Proposal
  onComplete: () => void
  /** Told what was decided, so the surface can say so after this record has left the queue. */
  onReceipt?: (receipt: HandoffReceipt) => void
  /**
   * Which reading of the change is open, held by the surface when it passes one.
   * The surface's layout swaps tree at `lg`, which remounts this pane, so a tab kept here would reset on a resize.
   */
  previewView?: PreviewView
  onPreviewViewChange?: (next: PreviewView) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const palette = usePalette(workspaceId)
  const regions = useRegions(workspaceId)

  // Apply and Reject are only meaningful while the proposal is pending.
  // Applied and rejected entries are read-only history.
  const isPending = proposal.status === 'pending'
  const policy = useWorkspacePolicy(workspaceId)
  const canWrite = policy.can('handoff.write')

  const validation = useProposalValidation(workspaceId, isPending ? proposal.id : null)
  const issues = validation.data?.issues ?? NO_ISSUES
  const errors = issues.filter(issue => issue.severity === 'error')
  const blockedByErrors = errors.length > 0

  // A pending proposal is read as merged onto the graph as it stands, which is what applying writes.
  // A settled one already records what it wrote.
  const merge = useProposalMerge(workspaceId, isPending ? proposal.id : null)
  const operations = (isPending ? merge.data?.operations : undefined) ?? proposal.operations
  const conflicts = merge.data?.conflicts ?? NO_CONFLICTS
  const merged = useMemo(() => idsWith(merge.data?.outcomes, 'merged'), [merge.data?.outcomes])
  const conflicted = useMemo(() => idsWith(merge.data?.outcomes, 'conflict'), [merge.data?.outcomes])
  const converged = merge.data?.outcomes.filter(item => item.outcome === 'converged').length ?? 0
  const [choices, choose] = useConflictChoices(proposal.id)
  // Offered only to a reader who may run the skill the ontology names, the check the server makes when it starts.
  const skills = useSkills(merge.data?.suggestionSkillId ? workspaceId : undefined)
  const suggestionSkill = skills.data?.items.find(skill => skill.id === merge.data?.suggestionSkillId)
  const canSuggest = suggestionSkill !== undefined && policy.can('skill.run', { skill: suggestionSkill.frontmatter, skillId: suggestionSkill.id })
  const suggestions = merge.data?.suggestions ?? []
  const resolutions = resolutionsFor(conflicts, choices, suggestions)
  const unresolved = conflicts.length - resolutions.length

  // Read against the graph as it stands, so an update can say what it replaces.
  const snapshot = useModelSnapshot(workspaceId)
  const change = useMemo(
    () => describeProposalChange(snapshot.data ?? EMPTY_SNAPSHOT, operations, issues),
    [snapshot.data, operations, issues],
  )

  const title = firstSentence(proposal.rationale)
  const hasMoreRationale = title !== proposal.rationale.trim()

  // Invalidate the whole proposals namespace for this workspace,
  // so the entry moves from Pending into Applied or Rejected, without a manual refresh.
  function invalidateProposals(): void {
    queryClient.invalidateQueries({ queryKey: queryKeys.proposals(workspaceId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) })
  }

  const apply = useMutation({
    mutationFn: () => api.applyProposal(workspaceId, proposal.id, resolutions),
    onSuccess: () => {
      invalidateProposals()
      queryClient.invalidateQueries({ queryKey: queryKeys.modelSnapshot(workspaceId) })
      onReceipt?.({ outcome: 'applied', title, detail: impactSentence(change, t) })
      onComplete()
    },
  })

  const reject = useMutation({
    mutationFn: (reason: string) => api.rejectProposal(workspaceId, proposal.id, reason),
    onSuccess: (_, reason) => {
      invalidateProposals()
      onReceipt?.({ outcome: 'rejected', title, detail: reason })
      onComplete()
    },
  })

  const placement = useMemo(
    () => regions ? placeProposal(regions.snapshot, regions.index, operations, regions.hierarchy) : NO_PLACEMENT,
    [regions, operations],
  )
  const changeIssues = useMemo(() => [...change.nodes, ...change.edges].flatMap(item => item.issues), [change])

  return (
    <PaletteProvider value={palette}>
      <div className="flex h-full flex-col overflow-hidden">
        <header className="shrink-0 space-y-1.5 border-b border-rule px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={proposal.status} label={t(`review.proposals.status.${proposal.status}`)} />
            <ImpactCounts change={change} />
          </div>
          <h2 className="text-base font-semibold leading-snug text-foreground">
            <ReferenceText text={title} />
          </h2>
          <RegionLine regions={placement.regions} />
          <p className="break-all font-mono text-2xs text-muted-foreground">{proposal.id}</p>
        </header>

        <ProposalPreview
          workspaceId={workspaceId}
          operations={operations}
          merged={merged}
          conflicted={conflicted}
          change={change}
          snapshotLoading={snapshot.isLoading}
          {...(hasMoreRationale ? { rationale: proposal.rationale } : {})}
          {...(previewView && onPreviewViewChange ? { view: previewView, onViewChange: onPreviewViewChange } : {})}
          before={(conflicts.length > 0 || blockedByErrors || converged > 0) && (
            // Whatever blocks Apply is stated above the change, with where each error is,
            // so a reviewer never has to hunt through the list for the reason the button will not press.
            <>
              {conflicts.length > 0 && (
                <ConflictPanel
                  workspaceId={workspaceId}
                  proposalId={proposal.id}
                  conflicts={conflicts}
                  suggestions={suggestions}
                  suggesting={merge.data?.suggesting ?? false}
                  choices={choices}
                  onChoose={choose}
                  canSuggest={canSuggest}
                  canWrite={canWrite}
                />
              )}
              {blockedByErrors && (
                <section className="rounded-md border border-danger-border bg-danger-muted px-3 py-2">
                  <h3 className="text-xs font-semibold text-danger-ink">
                    {t('review.proposals.blockedTitle', { count: errors.length })}
                  </h3>
                  <div className="mt-1.5 max-h-40 overflow-y-auto scrollbar-thin">
                    <IssueList issues={errors} showTarget />
                  </div>
                </section>
              )}
              {converged > 0 && <p className="text-xs text-muted-foreground">{t('review.proposals.merge.converged', { count: converged })}</p>}
            </>
          )}
        />

        {isPending && (
          <ActionBar
            effect={effectSentence(change, placement, t)}
            canWrite={canWrite}
            validating={validation.isLoading}
            validationError={validation.error}
            errorCount={errors.length}
            unresolved={unresolved}
            changeIssues={changeIssues}
            apply={apply}
            reject={reject}
          />
        )}
      </div>
    </PaletteProvider>
  )
}

type Translate = TFunction

interface ChangeCounts { added: number, updated: number, removed: number }

function countChange(change: ProposalChange): { nodes: ChangeCounts, edges: ChangeCounts } {
  const count = (items: readonly { kind: keyof ChangeCounts }[]): ChangeCounts => ({
    added: items.filter(item => item.kind === 'added').length,
    updated: items.filter(item => item.kind === 'updated').length,
    removed: items.filter(item => item.kind === 'removed').length,
  })
  return { nodes: count(change.nodes), edges: count(change.edges) }
}

type Kind = keyof ChangeCounts
const KINDS: readonly Kind[] = ['added', 'updated', 'removed']
const IMPACT_KEY = {
  added: 'review.proposals.impact.added',
  updated: 'review.proposals.impact.updated',
  removed: 'review.proposals.impact.removed',
} as const satisfies Record<Kind, TranslationKey>

/** One kind of change as a clause, such as "2 nodes and 1 edge added". */
function impactClause(kind: Kind, nodes: number, edges: number, t: Translate): string {
  const parts: string[] = []
  if (nodes > 0)
    parts.push(String(t('review.proposals.nodeCount', { count: nodes })))
  if (edges > 0)
    parts.push(String(t('review.proposals.edgeCount', { count: edges })))
  const what = parts.join(String(t('review.proposals.and')))
  return String(t(IMPACT_KEY[kind], { what }))
}

/** The change in one line, for the receipt a reviewer reads after the record has gone. */
function impactSentence(change: ProposalChange, t: Translate): string {
  const { nodes, edges } = countChange(change)
  const parts = KINDS
    .filter(kind => nodes[kind] + edges[kind] > 0)
    .map(kind => impactClause(kind, nodes[kind], edges[kind], t))
  return parts.length === 0
    ? String(t('review.proposals.impactEmpty'))
    : parts.join(String(t('review.proposals.listSeparator')))
}

/**
 * How big the change is, by kind, in the families the list and the graph use for the same kinds.
 * Small proposals are the ones whose effect is easiest to miss on the canvas,
 * such as an audit fix that only draws four edges.
 */
function ImpactCounts({ change }: { change: ProposalChange }) {
  const { t } = useTranslation()
  const { nodes, edges } = countChange(change)
  const tone = {
    added: 'text-success-ink',
    updated: 'text-info-ink',
    removed: 'text-danger-ink',
  } as const
  const glyph = { added: '+', updated: '~', removed: '−' } as const
  const kinds = KINDS.filter(kind => nodes[kind] + edges[kind] > 0)
  if (kinds.length === 0)
    return <span className="text-xs text-muted-foreground">{t('review.proposals.impactEmpty')}</span>
  return (
    <span className="flex flex-wrap items-baseline gap-x-2.5 text-2xs">
      {kinds.map(kind => (
        <span key={kind} className={cn('font-semibold', tone[kind])}>
          <span aria-hidden className="font-mono">{glyph[kind]}</span>
          {' '}
          {impactClause(kind, nodes[kind], edges[kind], t)}
        </span>
      ))}
    </span>
  )
}

/**
 * What applying does, in one sentence, from the same counts as the list and the place the map draws it in.
 * Said beside Apply, so the reviewer reads the effect at the moment they commit to it.
 */
function effectSentence(change: ProposalChange, placement: Placement, t: Translate): string {
  const impact = impactSentence(change, t)
  if (placement.anchor)
    return String(t('review.proposals.effectUnder', { impact, anchor: placement.anchor.name }))
  if (placement.regions.length > 0) {
    const regions = placement.regions.slice(0, REGIONS_NAMED).map(region => region.name).join(String(t('review.proposals.listSeparator')))
    return String(t('review.proposals.effectIn', { impact, regions }))
  }
  return impact
}

/**
 * The regions the change lands in, named the way the map names them, so a reviewer knows where to look before opening it.
 * A region the graph already holds opens in the peek, and one the proposal adds is named from the proposal.
 */
function RegionLine({ regions }: { regions: readonly PlacedNode[] }) {
  const { t } = useTranslation()
  if (regions.length === 0)
    return null
  const named = regions.slice(0, REGIONS_NAMED)
  const rest = regions.length - named.length
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      <span>{t('review.proposals.landsIn')}</span>
      {named.map(region => region.existing
        ? <NodeReferenceTag key={region.id} nodeId={region.id} />
        : (
            <span key={region.id} className="font-medium text-foreground">
              {region.name}
              <span className="ml-1 text-2xs font-medium text-success-ink">{t('review.proposals.newNode')}</span>
            </span>
          ))}
      {rest > 0 && <span>{t('review.proposals.moreRegions', { count: rest })}</span>}
    </p>
  )
}

type ActionMode = 'idle' | 'reject' | 'confirm'

/**
 * The decision, pinned under the change it decides, the same place the clarification keeps its answer.
 *
 * The effect sentence sits beside Apply, so what the button does is read at the moment it is pressed.
 * Warnings the change brings do not block Apply, but they are counted back once before it goes in.
 * Reject is the quieter of the two, outlined in danger ink, since Apply is the action the bar exists for.
 */
function ActionBar({ effect, canWrite, validating, validationError, errorCount, unresolved, changeIssues, apply, reject }: {
  effect: string
  canWrite: boolean
  validating: boolean
  validationError: unknown
  errorCount: number
  /** Conflicts with the graph no value has been picked for yet. */
  unresolved: number
  changeIssues: readonly ValidationIssue[]
  apply: UseMutationResult<unknown, Error, void>
  reject: UseMutationResult<unknown, Error, string>
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<ActionMode>('idle')
  const [reason, setReason] = useState('')
  // Drift is recorded doubt the reader already sees marked on the change, not a check this proposal failed, so it does not ask for a confirmation.
  const warnings = changeIssues.filter(issue => issue.severity === 'warning' && !isDriftIssue(issue)).length
  const blocked = errorCount > 0 || unresolved > 0
  const busy = apply.isPending || reject.isPending

  function pressApply(): void {
    if (warnings > 0)
      setMode('confirm')
    else
      apply.mutate()
  }

  return (
    <div className="shrink-0 space-y-2 border-t border-border bg-background px-4 py-3">
      {mode === 'reject'
        ? (
            <RejectForm
              value={reason}
              onChange={setReason}
              onCancel={() => {
                setMode('idle')
                setReason('')
              }}
              onSubmit={() => reject.mutate(reason.trim())}
              isPending={reject.isPending}
            />
          )
        : (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-64 space-y-1">
                <p className="text-xs font-medium text-foreground">{effect}</p>
                <Readiness
                  validating={validating}
                  error={validationError}
                  errorCount={errorCount}
                  unresolved={unresolved}
                  changeIssues={changeIssues}
                />
              </div>
              {canWrite && (mode === 'confirm'
                ? (
                    <div role="group" aria-label={t('review.proposals.confirmApplyLabel')} className="ml-auto flex flex-wrap items-center justify-end gap-2">
                      <span className="text-xs text-attention-ink">{t('review.proposals.confirmWarnings', { count: warnings })}</span>
                      <Button variant="ghost" size="sm" onClick={() => setMode('idle')} disabled={apply.isPending}>
                        {t('common.cancel')}
                      </Button>
                      <Button size="sm" autoFocus disabled={apply.isPending} onClick={() => apply.mutate()}>
                        {apply.isPending ? <Loader2 className="animate-spin" /> : <Check />}
                        {t('review.proposals.applyAnyway')}
                      </Button>
                    </div>
                  )
                : (
                    <div className="ml-auto flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-danger-border text-danger-ink hover:bg-danger-muted hover:text-danger-ink dark:border-danger-border dark:hover:bg-danger-muted"
                        disabled={busy}
                        onClick={() => setMode('reject')}
                      >
                        <X />
                        {t('common.reject')}
                      </Button>
                      <Button size="sm" disabled={busy || blocked || validating} onClick={pressApply}>
                        {apply.isPending ? <Loader2 className="animate-spin" /> : <Check />}
                        {t('common.apply')}
                      </Button>
                    </div>
                  ))}
            </div>
          )}
      {(apply.error || reject.error) && (
        <p role="alert" className="rounded-md border border-danger-border bg-danger-muted px-3 py-2 text-xs text-danger-ink">
          {(apply.error ?? reject.error)!.message}
        </p>
      )}
    </div>
  )
}

/**
 * Whether this proposal can go in, said under the sentence that says what it does.
 * Only what the proposal brings is counted here.
 * What validation finds elsewhere in the graph is listed under the change, and blocks Apply only when it is an error.
 * Why Apply will not press is a hint on the label rather than a `title` on a disabled button, which neither focus nor touch can reach.
 */
function Readiness({ validating, error, errorCount, unresolved, changeIssues }: {
  validating: boolean
  error: unknown
  errorCount: number
  unresolved: number
  changeIssues: readonly ValidationIssue[]
}) {
  const { t } = useTranslation()
  if (validating) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-info-ink">
        <Loader2 className="size-3.5 animate-spin" />
        {t('review.proposals.validating')}
      </span>
    )
  }
  if (error) {
    const message = error instanceof Error ? error.message : String(error)
    return (
      <span className="text-xs text-danger-ink">{t('review.proposals.validationRequestFailed', { message })}</span>
    )
  }
  if (unresolved > 0)
    return <span className="text-xs font-medium text-attention-ink">{t('review.proposals.merge.unresolved', { count: unresolved })}</span>
  if (errorCount > 0) {
    return (
      <HintText hint={t('review.proposals.applyBlockedTitle', { count: errorCount })} className="text-xs font-medium text-danger-ink">
        {t('review.proposals.blockedBadge', { count: errorCount })}
      </HintText>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <StatusBadge status="applied" label={t('review.proposals.readyToApply')} />
      <IssueMarks issues={changeIssues} />
    </span>
  )
}

function RejectForm({ value, onChange, onCancel, onSubmit, isPending }: {
  value: string
  onChange: (value: string) => void
  onCancel: () => void
  onSubmit: () => void
  isPending: boolean
}) {
  const { t } = useTranslation()
  const hasReason = value.trim().length > 0
  return (
    <div className="space-y-2">
      <label htmlFor="proposal-reject-reason" className="text-xs font-medium text-muted-foreground">
        {t('review.proposals.rejectReasonLabel')}
      </label>
      <textarea
        id="proposal-reject-reason"
        autoFocus
        value={value}
        onChange={e => onChange(e.target.value)}
        rows={3}
        placeholder={t('review.proposals.rejectReasonPlaceholder')}
        className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={!hasReason || isPending}
          onClick={onSubmit}
        >
          {isPending ? t('review.proposals.rejecting') : t('review.proposals.submitRejectionButton')}
        </Button>
      </div>
    </div>
  )
}

export type PreviewView = 'list' | 'graph'

/**
 * Two readings of the same change.
 *
 * - **List**: every node and edge the proposal touches, grouped by kind, with field-level before and after,
 * and the validation that concerns each one.
 * - **Graph**: what the change touches and one hop around it, drawn as the map draws a region,
 * with what it adds, updates, and removes marked. Removed nodes are read from the graph as it stands.
 *
 * From `xl` there is room for both, side by side, so the change reads as a change to the graph without a click.
 * Narrower, they share the pane behind a tab, the list first since it shows the whole effect.
 */
function ProposalPreview({ workspaceId, operations, merged, conflicted, change, snapshotLoading, rationale, before: leading, after: trailing, view: controlledView, onViewChange }: {
  workspaceId: string
  /** What applying writes, which for a pending proposal is its merge onto the graph as it stands. */
  operations: readonly GraphOperation[]
  /** Nodes and edges the merge folded into what the graph already holds. */
  merged: ReadonlySet<string>
  /** Nodes and edges with a conflict the panel above settles. */
  conflicted: ReadonlySet<string>
  change: ProposalChange
  snapshotLoading: boolean
  rationale?: string
  /** Shown above the change, in the column that scrolls with it. */
  before?: ReactNode
  /** Shown under the change, in the column that scrolls with it. */
  after?: ReactNode
  view?: PreviewView
  onViewChange?: (next: PreviewView) => void
}) {
  const { t } = useTranslation()
  const roomBeside = useMediaQuery(MD_QUERY)
  const palette = usePalette(workspaceId)
  const [view, setView] = useControllableState<PreviewView>(controlledView, onViewChange, 'list')
  const full = useProposalGraphDataSource(workspaceId, operations)
  const { data: snapshotBefore } = useModelSnapshot(workspaceId)
  // What the proposal removes is gone from the projected graph, so it is read from the graph as it stands.
  const changes = useMemo(() => ({
    removed: {
      nodes: (snapshotBefore?.nodes ?? []).filter(node => full.diff?.nodes.get(node.id) === 'removed'),
      edges: (snapshotBefore?.edges ?? []).filter(edge => full.diff?.edges.get(edge.id) === 'removed'),
    },
  }), [snapshotBefore, full.diff])
  // As the review always offered: on, the change and the nodes one step around it; off, the whole workspace with the change marked.
  const [onlyChanges, setOnlyChanges] = useState(true)
  const everything = useMemo(() => withRemoved(full, changes), [full, changes])
  // A node or an edge picked on the map opens its detail in a drawer over the map, as it does on the graph map.
  const { selectedNodeId, setSelectedNodeId, selectedEdgeId, setSelectedEdgeId, focusTarget: heldFocus, setFocusMode } = useFocusedSelection()
  const shown = useMemo(
    () => onlyChanges ? narrowToChangesWithRemoved(full, changes.removed.edges) : { ...full, nodes: everything.nodes, edges: everything.edges },
    [onlyChanges, full, changes, everything],
  )
  // Focus narrows what is drawn as it does on the graph page, to a node and everything one step from it in the whole graph,
  // so a change can be read against the nodes it lands among, whether or not the proposal touches them.
  const [expanded, setExpanded] = useState(false)
  const focusTarget = heldFocus !== null && everything.nodes.some(node => node.id === heldFocus) ? heldFocus : null
  const focusOn = focusTarget !== null
  const source = useMemo(() => focusTarget ? focusSlice({ ...full, nodes: everything.nodes, edges: everything.edges }, focusTarget) : shown, [shown, full, everything, focusTarget])
  const changedCount = (full.diff?.nodes.size ?? 0) + (full.diff?.edges.size ?? 0)

  const neighbours = useNodeNeighbors(everything.nodes, everything.edges, selectedNodeId)
  const selectedNode = selectedNodeId ? neighbours.nodesById.get(selectedNodeId) ?? null : null
  const selectedEdge = selectedEdgeId ? everything.edges.find(edge => edge.id === selectedEdgeId) ?? null : null
  const drawerOpen = selectedNode !== null || selectedEdge !== null
  const mapShown = view === 'graph'
  const closeDrawer = useCallback(() => {
    setSelectedNodeId(null)
    setSelectedEdgeId(null)
  }, [setSelectedNodeId, setSelectedEdgeId])
  useEffect(() => {
    if (!drawerOpen || !mapShown)
      return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      event.preventDefault()
      closeDrawer()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen, mapShown, closeDrawer])

  const list = (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scrollbar-thin">
      <div className="space-y-5">
        {leading}
        {snapshotLoading
          ? <p className="text-xs text-muted-foreground">{t('review.proposals.readingGraph')}</p>
          : <ProposalChangeList change={change} merged={merged} conflicted={conflicted} {...(rationale ? { rationale } : {})} />}
        {trailing}
      </div>
    </div>
  )
  const toggle = changedCount > 0 && (
    <div className="flex items-center gap-2">
      {/* An action on the selection, so it appears with one rather than sitting greyed out. */}
      {(selectedNodeId || focusOn) && <FocusToggle active={focusOn} disabled={!selectedNodeId && !focusOn} onChange={setFocusMode} />}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-pressed={onlyChanges}
            onClick={() => {
              // Focus draws from the whole graph, so asking for another scope ends it rather than being overridden by it.
              setOnlyChanges(!onlyChanges)
              setFocusMode(false)
            }}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors pointer-coarse:h-9',
              onlyChanges
                ? 'border-rule bg-accent text-foreground'
                : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <GitCompare className="size-3.5" />
            {t('review.proposals.onlyChanges')}
          </button>
        </TooltipTrigger>
        <TooltipContent>{onlyChanges ? t('review.proposals.onlyChangesOnTooltip') : t('review.proposals.onlyChangesOffTooltip')}</TooltipContent>
      </Tooltip>
      {!expanded && (
        // A change too large to read in a column opens nearly full screen, as a diagram does in a document.
        <Button variant="outline" size="icon-sm" aria-label={t('review.proposals.expandMap')} title={t('review.proposals.expandMap')} onClick={() => setExpanded(true)} className="pointer-coarse:size-9">
          <Maximize2 />
        </Button>
      )}
    </div>
  )
  // The drawer covers the map's right edge from md, and all of it below, so the fit leaves that much out.
  const covered = drawerOpen ? (roomBeside ? NODE_DETAIL_ASIDE_WIDTH : Number.POSITIVE_INFINITY) : 0
  const mapIn = (coveredRight: number) => (
    <SubgraphMap
      workspaceId={workspaceId}
      source={source}
      emphasizeAdded
      changes={changes}
      framed
      coveredRight={coveredRight}
      selectedNodeId={selectedNodeId}
      selectedEdgeId={selectedEdgeId}
      onSelectNode={setSelectedNodeId}
      onSelectEdge={setSelectedEdgeId}
    />
  )
  const map = mapIn(covered)
  const detail = drawerOpen && (
    <PaletteProvider value={palette}>
      <>
        {selectedNode
          ? (
              <NodeDetailPanel
                node={selectedNode}
                nodesById={neighbours.nodesById}
                incoming={neighbours.incoming}
                outgoing={neighbours.outgoing}
                onClose={closeDrawer}
                onSelectNode={id => setSelectedNodeId(id)}
              />
            )
          : selectedEdge && (
            <EdgeDetailPanel
              edge={selectedEdge}
              fromNode={neighbours.nodesById.get(selectedEdge.fromNodeId)}
              toNode={neighbours.nodesById.get(selectedEdge.toNodeId)}
              onClose={closeDrawer}
              onSelectNode={id => setSelectedNodeId(id)}
            />
          )}
      </>
    </PaletteProvider>
  )
  const drawer = drawerOpen && (
    <aside className={OVERLAY_ASIDE_CLASS}>
      {detail}
    </aside>
  )

  const expandedView = (
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <DialogContent className="flex h-[calc(100dvh-3rem)] w-[calc(100vw-3rem)] max-w-none flex-col gap-0 p-0 sm:max-w-none">
        <div className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-rule px-4 py-2 pr-12">
          <DialogTitle className="text-sm font-semibold">{t('review.proposals.viewGraph')}</DialogTitle>
          {toggle}
        </div>
        <div className="relative min-h-0 flex-1 p-4">
          {mapIn(drawerOpen ? NODE_DETAIL_ASIDE_WIDTH : 0)}
          {drawer}
        </div>
      </DialogContent>
    </Dialog>
  )

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <Tabs value={view} onValueChange={next => setView(next as PreviewView)}>
          <TabsList variant="line" aria-label={t('review.proposals.previewViewLabel')}>
            <TabsTrigger value="list">{t('review.proposals.viewList')}</TabsTrigger>
            <TabsTrigger value="graph">{t('review.proposals.viewGraph')}</TabsTrigger>
          </TabsList>
        </Tabs>
        {view === 'graph' && toggle}
      </div>
      {view === 'list'
        ? list
        : (
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 px-4 pt-3 pb-4">{map}</div>
              {drawer}
            </div>
          )}
      {expandedView}
    </section>
  )
}

/** The ids of the nodes and edges the merge gave this outcome. */
function idsWith(outcomes: readonly { key: string, outcome: string }[] | undefined, outcome: string): ReadonlySet<string> {
  if (!outcomes)
    return NO_IDS
  return new Set(outcomes.filter(item => item.outcome === outcome).map(item => changeTarget(item.key).id))
}
