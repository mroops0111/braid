import type { ChangeKind, GraphNode, NodeId, ValidationIssue, ValidationSeverity } from '@braidhq/schema'
import type { EdgeChange, FieldChange, NodeChange, ProposalChange } from './proposalChange'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionTitle } from '@/components/DetailPanel'
import { NodeTypeBadge } from '@/components/graph/NodeTypeBadge'
import { usePaletteContext } from '@/components/graph/usePalette'
import { NodeReferenceTag } from '@/components/references/ReferenceTag'
import { ReferenceText } from '@/components/references/ReferenceText'
import { Markdown } from '@/components/SkillTranscript/Markdown'
import { StatusBadge, statusDot } from '@/components/StatusBadge'
import { useGraphNavigation } from '@/lib/useGraphNavigation'
import { cn } from '@/lib/utils'
import { descriptionExcerpt, formatLines } from './proposalChange'

/**
 * The three kinds of change, in the families the node detail pane already gives them,
 * so a node marked New on the graph reads as the same thing here.
 */
const KIND_STYLE: Record<ChangeKind, { glyph: string, ink: string, mark: string }> = {
  added: { glyph: '+', ink: 'text-success-ink', mark: 'bg-success' },
  updated: { glyph: '~', ink: 'text-info-ink', mark: 'bg-info' },
  removed: { glyph: '−', ink: 'text-danger-ink', mark: 'bg-danger' },
}

const KIND_ORDER: readonly ChangeKind[] = ['added', 'updated', 'removed']
const NO_IDS: ReadonlySet<string> = new Set()

/**
 * A proposal read as what it does to the graph, grouped by kind of change, nodes before the edges between them.
 * It does not scroll on its own, so the column holding it can scroll the rationale, the list, and the run record together.
 *
 * Every node it names opens in the reference peek,
 * so a reviewer can look at what is being changed without losing the proposal.
 * Validation sits on the row it is about, which is where a reviewer is looking when they decide.
 */
export function ProposalChangeList({ change, rationale, merged = NO_IDS, conflicted = NO_IDS }: {
  change: ProposalChange
  /** The whole rationale, when the header could only show its first sentence. */
  rationale?: string
  /** Nodes and edges folded into what the graph already holds, marked so a reviewer knows the proposal added them too. */
  merged?: ReadonlySet<string>
  /** Nodes and edges with a conflict settled above the list, marked so a reviewer knows a field of theirs is still open. */
  conflicted?: ReadonlySet<string>
}) {
  const { t } = useTranslation()
  const empty = change.nodes.length === 0 && change.edges.length === 0
  return (
    <div className="space-y-5">
      {rationale && (
        <section>
          <SectionTitle>{t('review.proposals.rationale')}</SectionTitle>
          <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-foreground">
            <ReferenceText text={rationale.trim()} />
          </p>
        </section>
      )}
      {empty && (
        <p className="rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
          {t('review.proposals.noOperations')}
        </p>
      )}
      {KIND_ORDER.map((kind) => {
        const nodes = change.nodes.filter(item => item.kind === kind)
        const edges = change.edges.filter(item => item.kind === kind)
        if (nodes.length === 0 && edges.length === 0)
          return null
        return <ChangeGroup key={kind} kind={kind} nodes={nodes} edges={edges} addedNodes={change.addedNodes} merged={merged} conflicted={conflicted} />
      })}
      {change.elsewhere.length > 0 && <ElsewhereIssues issues={change.elsewhere} />}
    </div>
  )
}

function ChangeGroup({ kind, nodes, edges, addedNodes, merged, conflicted }: {
  kind: ChangeKind
  nodes: readonly NodeChange[]
  edges: readonly EdgeChange[]
  addedNodes: ReadonlyMap<NodeId, GraphNode>
  merged: ReadonlySet<string>
  conflicted: ReadonlySet<string>
}) {
  const { t } = useTranslation()
  const style = KIND_STYLE[kind]
  return (
    <section>
      <div className="flex items-center gap-2">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', style.mark)} />
        <SectionTitle>{t(`review.proposals.changeGroup.${kind}`)}</SectionTitle>
        <span className="text-2xs text-muted-foreground">
          {[
            nodes.length > 0 ? t('review.proposals.nodeCount', { count: nodes.length }) : null,
            edges.length > 0 ? t('review.proposals.edgeCount', { count: edges.length }) : null,
          ].filter(Boolean).join(' · ')}
        </span>
      </div>
      <ul className="mt-1.5 divide-y divide-border rounded-md border border-border bg-card">
        {nodes.map(item => <NodeChangeRow key={item.id} change={item} merged={merged.has(item.id)} conflicted={conflicted.has(item.id)} />)}
        {edges.map(item => <EdgeChangeRow key={item.id} change={item} addedNodes={addedNodes} />)}
      </ul>
    </section>
  )
}

function KindGlyph({ kind }: { kind: ChangeKind }) {
  const { t } = useTranslation()
  const style = KIND_STYLE[kind]
  return (
    <span className={cn('mt-px w-3 shrink-0 text-center font-mono text-xs font-semibold', style.ink)}>
      <span aria-hidden>{style.glyph}</span>
      <span className="sr-only">{t(`review.proposals.changeGroup.${kind}`)}</span>
    </span>
  )
}

function NodeChangeRow({ change, merged, conflicted }: { change: NodeChange, merged: boolean, conflicted: boolean }) {
  const { t } = useTranslation()
  const { node, kind } = change
  // An added node has nothing in the graph to peek at yet, so its own record is what opens.
  const hasDetail = kind === 'added' && (Boolean(node.description) || node.metadata.sourceReferences.length > 0)
  const [open, setOpen] = useState(false)
  const expandable = hasDetail || change.issues.length > 0
  return (
    <li className="px-3 py-2.5">
      <div className="flex items-start gap-2">
        <KindGlyph kind={kind} />
        <div className="min-w-0 flex-1 space-y-1">
          {/* Type mark then name on one line, as the detail panel's relation rows and History's effect list read. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <NodeTypeBadge type={node.type} />
            <p className={cn('min-w-0 text-xs font-medium leading-snug text-foreground', kind === 'removed' && 'line-through decoration-danger/70')}>
              {kind === 'added' || change.provisional
                ? node.name
                : <NodeReferenceTag nodeId={change.id} className="font-medium" />}
            </p>
            {kind === 'added' && <StatusBadge status={node.status} label={t(`graph.status.${node.status}`)} />}
            {merged && <span className="text-2xs font-medium text-info-ink">{t('review.proposals.merge.mergedIntoExisting')}</span>}
            {conflicted && <span className="text-2xs font-medium text-attention-ink">{t('review.proposals.merge.conflictAbove')}</span>}
            <IssueMarks issues={change.issues} />
          </div>
          {!change.provisional && <p className="break-all font-mono text-2xs text-muted-foreground">{change.id}</p>}
          {kind === 'updated' && <FieldChanges fields={change.fields} />}
          {kind === 'added' && node.description && !open && (
            <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              <ReferenceText text={descriptionExcerpt(node.description)} />
            </p>
          )}
        </div>
        {expandable && <ExpandButton open={open} onToggle={() => setOpen(value => !value)} />}
      </div>
      {open && (
        <div className="mt-2 ml-5 space-y-3 border-t border-border pt-2">
          {change.issues.length > 0 && <IssueList issues={change.issues} />}
          {kind === 'added' && node.description && (
            <div>
              <h4 className="text-xs font-medium text-muted-foreground">{t('common.description')}</h4>
              <div className="mt-0.5 text-xs leading-relaxed text-foreground">
                <Markdown text={node.description} />
              </div>
            </div>
          )}
          {kind === 'added' && node.metadata.sourceReferences.length > 0 && (
            <div>
              <h4 className="text-xs font-medium text-muted-foreground">
                {t('review.proposals.fields.sourceReferences')}
              </h4>
              <ul className="mt-0.5 space-y-0.5">
                {node.metadata.sourceReferences.map((ref, index) => (
                  <li key={`${ref.sourceId}-${index}`} className="font-mono text-2xs text-foreground [overflow-wrap:anywhere]">
                    {ref.sourceId}
                    <span className="text-muted-foreground">
                      {' · '}
                      {formatLines(ref.location.uri, ref.location.startLine, ref.location.endLine)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function EdgeChangeRow({ change, addedNodes }: { change: EdgeChange, addedNodes: ReadonlyMap<NodeId, GraphNode> }) {
  const { t } = useTranslation()
  const palette = usePaletteContext()
  const { edge, kind } = change
  const [open, setOpen] = useState(false)
  return (
    <li className="px-3 py-2.5">
      <div className="flex items-start gap-2">
        <KindGlyph kind={kind} />
        <div className="min-w-0 flex-1 space-y-1">
          {/* Read as a sentence in the relation's own direction, the way the node pane lists edges. */}
          <p className={cn('text-xs leading-relaxed text-foreground', kind === 'removed' && 'line-through decoration-danger/70')}>
            <Endpoint nodeId={edge.fromNodeId} addedNodes={addedNodes} />
            <span className="mx-1.5 text-2xs font-medium [font-variant-caps:all-small-caps] text-muted-foreground">
              {palette.edgeLabel(edge.type)}
              {' →'}
            </span>
            <Endpoint nodeId={edge.toNodeId} addedNodes={addedNodes} />
          </p>
          {(change.cascaded || change.issues.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {change.cascaded && <span className="text-2xs text-muted-foreground">{t('review.proposals.cascaded')}</span>}
              <IssueMarks issues={change.issues} />
            </div>
          )}
          {kind === 'updated' && <FieldChanges fields={change.fields} />}
        </div>
        {change.issues.length > 0 && <ExpandButton open={open} onToggle={() => setOpen(value => !value)} />}
      </div>
      {open && (
        <div className="mt-2 ml-5 border-t border-border pt-2">
          <IssueList issues={change.issues} />
        </div>
      )}
    </li>
  )
}

/**
 * One end of an edge.
 * A node already in the graph opens in the peek.
 * One this proposal adds is named from the proposal, since nothing can look it up yet.
 */
function Endpoint({ nodeId, addedNodes }: { nodeId: NodeId, addedNodes: ReadonlyMap<NodeId, GraphNode> }) {
  const { t } = useTranslation()
  const palette = usePaletteContext()
  const added = addedNodes.get(nodeId)
  if (!added)
    return <NodeReferenceTag nodeId={nodeId} />
  return (
    <span className="font-medium">
      <i aria-hidden className="mr-1 inline-block h-[5px] w-3 rounded-full align-middle" style={{ background: palette.nodeColor(added.type) }} />
      {added.name}
      <span className="ml-1 text-2xs font-medium text-success-ink">{t('review.proposals.newNode')}</span>
    </span>
  )
}

/** A description's opening as plain prose, for the two lines a collapsed row has room for. */

function ExpandButton({ open, onToggle }: { open: boolean, onToggle: () => void }) {
  const { t } = useTranslation()
  const label = open ? t('review.proposals.hideDetails') : t('review.proposals.showDetails')
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={label}
      title={label}
      className="-mr-1.5 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
    </button>
  )
}

/**
 * Before and after, one field to a row.
 * Old on a danger ground and new on a success ground, the convention every diff a reviewer has read already uses.
 */
function FieldChanges({ fields }: { fields: readonly FieldChange[] }) {
  const { t } = useTranslation()
  if (fields.length === 0)
    return <p className="text-xs text-muted-foreground">{t('review.proposals.noFieldChanges')}</p>
  return (
    <dl className="mt-1 space-y-2">
      {fields.map(field => (
        <div key={field.field}>
          <dt className="text-xs font-medium text-muted-foreground">{t(`review.proposals.fields.${field.field}`)}</dt>
          <dd className="mt-0.5 space-y-0.5">
            <FieldValues field={field} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

function FieldValues({ field }: { field: FieldChange }) {
  const { t } = useTranslation()
  if (field.kind === 'list') {
    return (
      <>
        {field.removed.map(item => <DiffLine key={`-${item}`} side="before">{item}</DiffLine>)}
        {field.added.map(item => <DiffLine key={`+${item}`} side="after">{item}</DiffLine>)}
      </>
    )
  }
  const render = (value: string | undefined) => {
    if (value === undefined || value === '')
      return <span className="italic text-muted-foreground">{t('review.proposals.unset')}</span>
    switch (field.kind) {
      case 'text':
        return <LongText text={value} />
      case 'status':
        return <StatusBadge status={value} label={t(`graph.status.${value as GraphNode['status']}`)} />
      case 'nodeType':
        return <NodeTypeBadge type={value as GraphNode['type']} />
      case 'edgeType':
        return <EdgeTypeLabel type={value} />
      case 'node':
        return <NodeReferenceTag nodeId={value as NodeId} />
      default: {
        const exhaustive: never = field
        throw new Error(`Unhandled field: ${JSON.stringify(exhaustive)}`)
      }
    }
  }
  return (
    <>
      <DiffLine side="before">{render(field.before)}</DiffLine>
      <DiffLine side="after">{render(field.after)}</DiffLine>
    </>
  )
}

const LONG_TEXT = 280

/**
 * A field value that may run to many paragraphs, such as a description.
 * Folded to a few lines on each side of the diff, so one long field does not bury the rest of the change.
 */
function LongText({ text }: { text: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  if (text.length <= LONG_TEXT)
    return <ReferenceText text={text} />
  return (
    <>
      <span className={cn('block', !open && 'line-clamp-4')}><ReferenceText text={text} /></span>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        className="mt-0.5 rounded-sm text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? t('review.proposals.showLess') : t('review.proposals.showMore')}
      </button>
    </>
  )
}

function EdgeTypeLabel({ type }: { type: string }) {
  const palette = usePaletteContext()
  return <span className="text-2xs font-medium [font-variant-caps:all-small-caps] text-muted-foreground">{palette.edgeLabel(type as Parameters<typeof palette.edgeLabel>[0])}</span>
}

function DiffLine({ side, children }: { side: 'before' | 'after', children: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'flex gap-1.5 rounded-sm px-1.5 py-0.5 text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]',
        side === 'before' ? 'bg-danger-muted' : 'bg-success-muted',
      )}
    >
      <span className={cn('shrink-0 font-mono font-semibold', side === 'before' ? 'text-danger-ink' : 'text-success-ink')}>
        <span aria-hidden>{side === 'before' ? '−' : '+'}</span>
        <span className="sr-only">{t(side === 'before' ? 'review.proposals.before' : 'review.proposals.after')}</span>
      </span>
      <div className="min-w-0 flex-1 whitespace-pre-wrap">{children}</div>
    </div>
  )
}

const SEVERITY_ORDER: readonly ValidationSeverity[] = ['error', 'warning', 'info']

/**
 * The status a validation severity wears.
 * A validation warning asks for a second look at the proposal, which is not drift on a node,
 * so it reads in the attention family rather than the signal colour drift owns.
 */
function severityStatus(severity: ValidationSeverity): string {
  return severity === 'warning' ? 'validationWarning' : severity
}

/**
 * Drift recorded on a node reaches the proposal as a validation issue, but it is recorded uncertainty about the graph,
 * not a finding about this change, so it is counted and marked apart from the checks the proposal has to pass.
 */
export function isDriftIssue(issue: ValidationIssue): boolean {
  return issue.code === 'evidence.drift'
}

/** The validator prefixes drift with an English address the row already gives, so only the description is shown. */
function issueText(issue: ValidationIssue): string {
  return isDriftIssue(issue) ? issue.message.replace(/^Drift on ".*?": /s, '') : issue.message
}

/** How many issues a row carries, by severity, in the families every status badge uses, with drift counted apart. */
export function IssueMarks({ issues }: { issues: readonly ValidationIssue[] }) {
  const { t } = useTranslation()
  if (issues.length === 0)
    return null
  const checks = issues.filter(issue => !isDriftIssue(issue))
  const drifts = issues.length - checks.length
  return (
    <>
      {SEVERITY_ORDER.map((severity) => {
        const count = checks.filter(issue => issue.severity === severity).length
        if (count === 0)
          return null
        return <StatusBadge key={severity} status={severityStatus(severity)} label={t(`review.proposals.issueCount.${severity}`, { count })} />
      })}
      {drifts > 0 && <StatusBadge status="drifted" label={t('review.proposals.issueCount.drift', { count: drifts })} />}
    </>
  )
}

export function IssueList({ issues, showTarget = false }: { issues: readonly ValidationIssue[], showTarget?: boolean }) {
  const { t } = useTranslation()
  const sorted = [...issues].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))
  return (
    <ul className="space-y-1.5">
      {sorted.map((issue, index) => (
        <li key={`${issue.code}-${index}`} className="flex items-start gap-2 text-xs leading-relaxed">
          <span aria-hidden className={cn('mt-1 size-2 shrink-0 rounded-full', statusDot(isDriftIssue(issue) ? 'drifted' : severityStatus(issue.severity)))} />
          <div className="min-w-0 flex-1">
            <span className="sr-only">{isDriftIssue(issue) ? t('review.proposals.fields.driftIssues') : t(`graph.severity.${issue.severity}`)}</span>
            <span className="text-foreground"><ReferenceText text={issueText(issue)} /></span>
            {showTarget && issue.nodeId && (
              <span className="ml-1 text-muted-foreground">
                {'→ '}
                <NodeReferenceTag nodeId={issue.nodeId} />
              </span>
            )}
            {showTarget && !issue.nodeId && (issue.edgeId ?? issue.path) && <IssueAddress issue={issue} />}
          </div>
        </li>
      ))}
    </ul>
  )
}

/**
 * Where an issue points when it is not a node.
 * An edge has no reference kind yet, so it keeps the button that centres it in the graph.
 */
function IssueAddress({ issue }: { issue: ValidationIssue }) {
  const { t } = useTranslation()
  const nav = useGraphNavigation()
  const edgeId = issue.edgeId
  if (edgeId && nav) {
    return (
      <span className="ml-1 text-muted-foreground">
        {'→ '}
        <button
          type="button"
          onClick={() => nav.focusEdge(edgeId)}
          className="rounded-sm font-mono underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={t('review.proposals.openInGraphButton')}
        >
          {edgeId}
        </button>
      </span>
    )
  }
  return (
    <span className="ml-1 font-mono text-muted-foreground">
      {'→ '}
      {edgeId ?? issue.path}
    </span>
  )
}

/**
 * What validation finds in the rest of the graph, which this proposal neither causes nor clears.
 * Folded away by default, since on a large workspace it is mostly the drift already recorded on nodes the proposal never touches.
 */
function ElsewhereIssues({ issues }: { issues: readonly ValidationIssue[] }) {
  const { t } = useTranslation()
  const hasErrors = issues.some(issue => issue.severity === 'error')
  // An error here still blocks Apply, so it is not something to find by opening a fold.
  const [open, setOpen] = useState(hasErrors)
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        className="flex min-h-9 w-full items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? <ChevronDown className="size-3.5 text-muted-foreground" /> : <ChevronRight className="size-3.5 text-muted-foreground" />}
        <SectionTitle>{t('review.proposals.elsewhereTitle')}</SectionTitle>
        <span className="flex flex-wrap items-center gap-1.5">
          <IssueMarks issues={issues} />
        </span>
      </button>
      <p className="mt-0.5 pl-5.5 text-xs text-muted-foreground">{t('review.proposals.elsewhereHint')}</p>
      {open && (
        <div className="mt-2 max-h-80 overflow-y-auto rounded-md border border-border bg-card px-3 py-2 scrollbar-thin">
          <IssueList issues={issues} showTarget />
        </div>
      )}
    </section>
  )
}
