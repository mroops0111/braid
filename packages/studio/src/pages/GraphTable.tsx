import type { ChangeKind, EdgeId, GraphEdge, GraphNode, NodeId, NodeTypeId, ProposalDiff } from '@braidhq/schema'
import { GitBranch, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/EmptyState'
import { EdgeDetailPanel } from '@/components/graph/EdgeDetailPanel'
import { type GraphDataSource, useLiveGraphDataSource } from '@/components/graph/GraphDataSource'
import { computeNeighborhood } from '@/components/graph/neighborhood'
import { NodeDetailPanel } from '@/components/graph/NodeDetailPanel'
import { NodeTypeBadge } from '@/components/graph/NodeTypeBadge'
import { DOCKED_ASIDE_CLASS } from '@/components/graph/styleTokens'
import { useNodeNeighbors } from '@/components/graph/useNodeNeighbors'
import { PaletteProvider, usePalette, usePaletteContext } from '@/components/graph/usePalette'
import { StatusBadge } from '@/components/StatusBadge'
import { SurfaceBand } from '@/components/SurfaceBand'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIncrementalRows } from '@/lib/incrementalRows'
import { isOverlayOpen, isTypingTarget } from '@/lib/keyboard'
import { optional } from '@/lib/optional'
import { useControllableState } from '@/lib/useControllableState'
import { cn } from '@/lib/utils'

/**
 * The selected row is boxed in the thin ink rule a selected `ListRow` takes, rather than only greyed,
 * since grey is also what the pointer leaves behind on every row it crosses.
 */
// An inset outline rather than a box shadow, since WebKit paints no shadow on a table row.
const SELECTED_ROW_CLASS = 'bg-card outline outline-[1.5px] -outline-offset-[1.5px] outline-rule hover:bg-card'

/**
 * A row outside the selection's one-hop neighbourhood, faded as the map fades what a selection does not touch,
 * so the connected rows stand out by contrast rather than by a change of ink alone.
 * A pointer over it brings it back to full strength, so it can still be read before it is picked.
 */
const MUTED_ROW_CLASS = 'opacity-35 hover:opacity-100'

interface GraphTablePageProps {
  workspaceId: string
  /**
   * Optional data source. Defaults to the live workspace snapshot.
   * Proposal previews pass a derived source carrying a `diff` map, so the Change column lights up.
   */
  source?: GraphDataSource
  /**
   * Controlled selection.
   * When both `selectedNodeId` and `onSelectNode` are provided, the table defers ownership to the parent,
   * so the sibling map shares the highlight.
   */
  selectedNodeId?: NodeId | null
  onSelectNode?: (id: NodeId | null) => void
  /**
   * Controlled edge selection. Mirrors `selectedNodeId`.
   * Mutual exclusion is the parent's responsibility.
   * When uncontrolled the table maintains the invariant internally.
   */
  selectedEdgeId?: EdgeId | null
  onSelectEdge?: (id: EdgeId | null) => void
  /**
   * The node Focus narrows to, from `useFocusedSelection`, so the table lists only it and the nodes one step from it.
   * Null shows every row, muting those outside the selection's neighbourhood.
   */
  focusTarget?: NodeId | null
  /**
   * When `true`, `added` rows carry a green ring on top of the Change badge,
   * so a small diff against a large graph still draws the eye.
   * Has no effect outside proposal preview.
   */
  emphasizeAdded?: boolean
  /** Opens the command palette on its node search, from the table's own band. */
  /**
   * The map's scope, so the table lists the nodes the map shows: those in its open region, without the types its legend hides.
   * Absent when the map shows everything.
   */
  scope?: TableScope
  onClearRegion?: () => void
  onShowAllTypes?: () => void
  /** Opens the Units view on a unit behind the picked node. Absent for a preview source, which has no units of its own. */
  onOpenUnit?: (key: string) => void
}

export function GraphTablePage(props: GraphTablePageProps) {
  // Type colours come from the workspace's ontology via PaletteProvider,
  // so the table's badges read the same hues as the map's nodes.
  const palette = usePalette(props.workspaceId)
  return (
    <PaletteProvider value={palette}>
      <GraphTableInner {...props} />
    </PaletteProvider>
  )
}

function GraphTableInner({
  workspaceId,
  source,
  selectedNodeId: controlledSelected,
  onSelectNode,
  selectedEdgeId: controlledEdgeSelected,
  onSelectEdge,
  focusTarget = null,
  emphasizeAdded = false,
  scope,
  onClearRegion,
  onShowAllTypes,
  onOpenUnit,
}: GraphTablePageProps) {
  const { t } = useTranslation()
  const liveSource = useLiveGraphDataSource(workspaceId)
  const effective = source ?? liveSource
  const [selectedId, setSelectedId] = useControllableState<NodeId | null>(controlledSelected, onSelectNode, null)
  const [selectedEdgeId, setSelectedEdgeId] = useControllableState<EdgeId | null>(controlledEdgeSelected, onSelectEdge, null)
  // Nodes and edges are read one at a time, since a long node table would leave the edges thousands of rows down.
  // An edge already chosen elsewhere opens on the table that holds it.
  const [shown, setShown] = useState<'nodes' | 'edges'>(() => controlledEdgeSelected && !controlledSelected ? 'edges' : 'nodes')

  // Mutual-exclusion helpers match the map's invariant, so a user bouncing between the two views never lands,
  // on a state where both a node and an edge are highlighted at once.
  const selectNode = (id: NodeId | null): void => {
    setSelectedId(id)
    setSelectedEdgeId(null)
  }
  const selectEdge = (id: EdgeId | null): void => {
    setSelectedEdgeId(id)
    setSelectedId(null)
  }

  // Esc puts the detail away, as it does on the map, unless a field or a dialog has the key.
  useEffect(() => {
    if (!selectedId && !selectedEdgeId)
      return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      if (isTypingTarget(event.target))
        return
      if (isOverlayOpen())
        return
      setSelectedId(null)
      setSelectedEdgeId(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, selectedEdgeId, setSelectedId, setSelectedEdgeId])

  const neighborhood = useMemo(
    () => computeNeighborhood(selectedId, effective.edges),
    [selectedId, effective.edges],
  )
  const focused = useMemo(
    () => focusTarget ? computeNeighborhood(focusTarget, effective.edges) : null,
    [focusTarget, effective.edges],
  )

  if (effective.isLoading)
    return <div className="p-4 text-sm text-muted-foreground">{t('graph.loadingGraph')}</div>
  if (effective.nodes.length === 0) {
    return (
      <EmptyState
        icon={GitBranch}
        title={t('graph.empty.title')}
        description={t('graph.empty.tableDescription')}
      />
    )
  }

  const { diff } = effective
  const { nodes, edges } = scopeGraph(effective.nodes, effective.edges, scope)
  const selectedNode = selectedId ? nodes.find(n => n.id === selectedId) ?? null : null
  const selectedEdge = selectedEdgeId ? edges.find(e => e.id === selectedEdgeId) ?? null : null
  const selectedEdgeFromNode = selectedEdge ? nodes.find(n => n.id === selectedEdge.fromNodeId) : undefined
  const selectedEdgeToNode = selectedEdge ? nodes.find(n => n.id === selectedEdge.toNodeId) : undefined
  // Focused, the table lists only the focus's neighbourhood.
  // Otherwise every row stays, and those outside the selection's neighbourhood are muted.
  const showAll = focused === null
  const visibleNodes = focused ? nodes.filter(n => focused.neighbors.has(n.id)) : nodes
  const visibleEdges = focused ? edges.filter(e => focused.incidentEdges.has(e.id)) : edges
  const { nodesById, incoming, outgoing } = useNodeNeighbors(nodes, edges, selectedId)
  return (
    <div className="relative flex h-full">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <SurfaceBand
          className="px-4"
        >
          <Tabs value={shown} onValueChange={next => setShown(next as 'nodes' | 'edges')}>
            <TabsList variant="line">
              <TabsTrigger value="nodes">{t('graph.table.nodesTitle', { count: visibleNodes.length })}</TabsTrigger>
              <TabsTrigger value="edges">{t('graph.table.edgesTitle', { count: visibleEdges.length })}</TabsTrigger>
            </TabsList>
          </Tabs>
        </SurfaceBand>
        {scope && (
          // What the map has narrowed to, said once and undone in one press, so the counts above are never a surprise.
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs">
            {scope.regionName && (
              <ScopeChip label={t('graph.table.scopeRegion', { region: scope.regionName })} clearLabel={t('graph.table.clearRegion')} {...(onClearRegion ? { onClear: onClearRegion } : {})} />
            )}
            {scope.hiddenTypes.size > 0 && (
              <ScopeChip label={t('graph.table.scopeHiddenTypes', { count: scope.hiddenTypes.size })} clearLabel={t('graph.table.showAllTypes')} {...(onShowAllTypes ? { onClear: onShowAllTypes } : {})} />
            )}
          </div>
        )}
        {/* Scrolls both ways, so long ids widen the tables inside this box rather than pushing the name off screen. */}
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin">
          {shown === 'nodes'
            ? (
                <NodeTable
                  nodes={visibleNodes}
                  selectedId={selectedId}
                  onSelect={node => selectNode(node.id)}
                  neighbors={neighborhood.neighbors}
                  dim={!showAll ? false : selectedId !== null}
                  emphasizeAdded={emphasizeAdded}
                  {...optional({ diff })}
                />
              )
            : (
                <EdgeTable
                  edges={visibleEdges}
                  nodesById={nodesById}
                  incidentEdges={neighborhood.incidentEdges}
                  selectedId={selectedEdgeId}
                  onSelect={edge => selectEdge(edge.id)}
                  dim={!showAll ? false : selectedId !== null}
                  emphasizeAdded={emphasizeAdded}
                  {...optional({ diff })}
                />
              )}
        </div>
      </div>
      {selectedNode && (
        <aside className={DOCKED_ASIDE_CLASS}>
          <NodeDetailPanel
            node={selectedNode}
            nodesById={nodesById}
            incoming={incoming}
            outgoing={outgoing}
            onClose={() => selectNode(null)}
            onSelectNode={id => selectNode(id)}
            {...(onOpenUnit ? { units: { workspaceId, onOpenUnit } } : {})}
          />
        </aside>
      )}
      {!selectedNode && selectedEdge && (
        <aside className={DOCKED_ASIDE_CLASS}>
          <EdgeDetailPanel
            edge={selectedEdge}
            fromNode={selectedEdgeFromNode}
            toNode={selectedEdgeToNode}
            onClose={() => selectEdge(null)}
            onSelectNode={id => selectNode(id)}
          />
        </aside>
      )}
    </div>
  )
}

function NodeTable({
  nodes,
  diff,
  selectedId,
  onSelect,
  neighbors,
  dim,
  emphasizeAdded,
}: {
  nodes: readonly GraphNode[]
  diff?: ProposalDiff
  selectedId: string | null
  onSelect: (node: GraphNode) => void
  /** Used to mute rows outside the selection's neighbourhood when `dim` is on. */
  neighbors: ReadonlySet<NodeId>
  /** When true, rows not in `neighbors` are quieted with `MUTED_ROW_CLASS`. */
  dim: boolean
  /** When true, `added` rows take the success ground, so a small diff against a large graph still draws the eye. */
  emphasizeAdded: boolean
}) {
  const { t } = useTranslation()
  const showChange = diff !== undefined
  const { shown, sentinelRef } = useIncrementalRows(nodes.length, selectedId ? nodes.findIndex(node => node.id === selectedId) : -1)
  return (
    <section>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            {showChange && <th className="w-24 whitespace-nowrap px-4 py-2 text-left font-semibold">{t('graph.table.columnChange')}</th>}
            <th className="w-px whitespace-nowrap px-4 py-2 text-left font-semibold">{t('common.type')}</th>
            <th className="min-w-48 px-4 py-2 text-left font-semibold">{t('common.name')}</th>
            <th className="px-4 py-2 text-left font-semibold">{t('graph.table.columnId')}</th>
            <th className="whitespace-nowrap px-4 py-2 text-left font-semibold">{t('common.status')}</th>
          </tr>
        </thead>
        <tbody>
          {nodes.slice(0, shown).map((node) => {
            const muted = dim && !neighbors.has(node.id)
            const change = diff?.nodes.get(node.id)
            const added = change === 'added' && emphasizeAdded
            return (
              <tr
                key={node.id}
                onClick={() => onSelect(node)}
                className={cn(
                  // Cells sit on one baseline, since a middle-aligned type badge rides low beside the name.
                  '[&>td]:align-baseline cursor-pointer border-b border-border/50 transition-[opacity,background-color] duration-150 hover:bg-accent',
                  node.id === selectedId && SELECTED_ROW_CLASS,
                  added && 'bg-success-muted',
                  muted && MUTED_ROW_CLASS,
                )}
              >
                {showChange && (
                  <td className="px-4 py-1.5">
                    <ChangeBadge change={change} />
                  </td>
                )}
                <td className="whitespace-nowrap px-4 py-1.5">
                  {/* The badge takes its baseline from its label rather than its colour bar, so it sits on the row's baseline. */}
                  <NodeTypeBadge type={node.type} className="items-baseline [&>i]:self-center" />
                </td>
                <td className="min-w-48 px-4 py-1.5 text-foreground">{node.name}</td>
                <td className="whitespace-nowrap px-4 py-1.5 font-mono text-xs text-muted-foreground">{node.id}</td>
                <td className="whitespace-nowrap px-4 py-1.5">
                  <StatusBadge status={node.status} label={t(`graph.status.${node.status}`)} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <RowsSentinel shown={shown} total={nodes.length} sentinelRef={sentinelRef} />
    </section>
  )
}

function EdgeTable({
  edges,
  nodesById,
  diff,
  incidentEdges,
  selectedId,
  onSelect,
  dim,
  emphasizeAdded,
}: {
  edges: readonly GraphEdge[]
  nodesById: ReadonlyMap<NodeId, GraphNode>
  diff?: ProposalDiff
  incidentEdges: ReadonlySet<EdgeId>
  selectedId: EdgeId | null
  onSelect: (edge: GraphEdge) => void
  dim: boolean
  emphasizeAdded: boolean
}) {
  const { t } = useTranslation()
  const { shown, sentinelRef } = useIncrementalRows(edges.length, selectedId ? edges.findIndex(edge => edge.id === selectedId) : -1)
  if (edges.length === 0)
    return <p className="px-4 py-6 text-xs text-muted-foreground">{t('graph.table.noEdges')}</p>
  const showChange = diff !== undefined
  return (
    <section>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            {showChange && <th className="w-24 whitespace-nowrap px-4 py-2 text-left font-semibold">{t('graph.table.columnChange')}</th>}
            <th className="w-px whitespace-nowrap px-4 py-2 text-left font-semibold">{t('common.type')}</th>
            <th className="px-4 py-2 text-left font-semibold">{t('graph.table.columnFrom')}</th>
            <th className="px-4 py-2 text-left font-semibold">{t('graph.table.columnTo')}</th>
          </tr>
        </thead>
        <tbody>
          {edges.slice(0, shown).map((edge) => {
            const muted = dim && !incidentEdges.has(edge.id)
            const change = diff?.edges.get(edge.id)
            const added = change === 'added' && emphasizeAdded
            return (
              <tr
                key={edge.id}
                onClick={() => onSelect(edge)}
                className={cn(
                  'cursor-pointer border-b border-border/50 transition-[opacity,background-color] duration-150 hover:bg-accent',
                  edge.id === selectedId && SELECTED_ROW_CLASS,
                  added && 'bg-success-muted',
                  muted && MUTED_ROW_CLASS,
                )}
              >
                {showChange && (
                  <td className="px-4 py-1.5">
                    <ChangeBadge change={change} />
                  </td>
                )}
                <td className="whitespace-nowrap px-4 py-1.5">
                  <EdgeTypePill type={edge.type} />
                </td>
                <EndpointCell id={edge.fromNodeId} node={nodesById.get(edge.fromNodeId)} />
                <EndpointCell id={edge.toNodeId} node={nodesById.get(edge.toNodeId)} />
              </tr>
            )
          })}
        </tbody>
      </table>
      <RowsSentinel shown={shown} total={edges.length} sentinelRef={sentinelRef} />
    </section>
  )
}

/**
 * Where the next window of rows is fetched, a little before the reader reaches the end of the drawn ones.
 * It also says how many are drawn, so a reader who searches the page knows the rest are still to come.
 */
function RowsSentinel({ shown, total, sentinelRef }: {
  shown: number
  total: number
  sentinelRef: (element: HTMLElement | null) => (() => void) | undefined
}) {
  const { t } = useTranslation()
  if (shown >= total)
    return null
  return (
    <p ref={sentinelRef} className="px-4 py-3 text-2xs text-muted-foreground">
      {t('graph.table.rowsShown', { shown, total })}
    </p>
  )
}

const CHANGE_BADGE_CLASS: Record<ChangeKind, string> = {
  added: 'bg-success-muted text-success-ink border-success-border',
  updated: 'bg-info-muted text-info-ink border-info-border',
  removed: 'bg-danger-muted text-danger-ink border-danger-border',
}

/** One end of an edge, by the node's name, with its id beneath in mono for the reader matching ids. */
function EndpointCell({ id, node }: { id: NodeId, node: GraphNode | undefined }) {
  return (
    <td className="min-w-48 px-4 py-1.5">
      {node && <span className="block text-foreground">{node.name}</span>}
      <span className={cn('block whitespace-nowrap font-mono text-2xs', node ? 'text-muted-foreground' : 'text-foreground')}>{id}</span>
    </td>
  )
}

function EdgeTypePill({ type }: { type: GraphEdge['type'] }) {
  // A mark on a thing, set like the node type beside it: the ontology colour as a short bar, then the label in small caps ink.
  // The label stays in ink, since a tinted label loses contrast on some type colours.
  const palette = usePaletteContext()
  const color = palette.edgeColor(type)
  return (
    <span className="inline-flex items-center gap-1.5 text-2xs font-semibold [font-variant-caps:all-small-caps] text-foreground">
      <i aria-hidden className="h-[3px] w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      {palette.edgeLabel(type)}
    </span>
  )
}

function ChangeBadge({ change }: { change: ChangeKind | undefined }) {
  const { t } = useTranslation()
  if (!change)
    return <span className="text-2xs text-muted-foreground/50">·</span>
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded border px-1.5 py-0.5 text-2xs font-medium ${CHANGE_BADGE_CLASS[change]}`}>
      {t(`graph.table.change.${change}`)}
    </span>
  )
}

/** What the map has narrowed the graph to, for the table to list the same nodes. */
export interface TableScope {
  readonly regionName?: string
  /** The open region's container and its members. Absent when no region is open. */
  readonly memberIds?: ReadonlySet<NodeId>
  readonly hiddenTypes: ReadonlySet<NodeTypeId>
}

/** The nodes inside the scope, and the edges whose two ends both are. */
export function scopeGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[], scope: TableScope | undefined): { nodes: readonly GraphNode[], edges: readonly GraphEdge[] } {
  if (!scope)
    return { nodes, edges }
  const kept = nodes.filter(node => (!scope.memberIds || scope.memberIds.has(node.id)) && !scope.hiddenTypes.has(node.type))
  const ids = new Set(kept.map(node => node.id))
  return { nodes: kept, edges: edges.filter(edge => ids.has(edge.fromNodeId) && ids.has(edge.toNodeId)) }
}

function ScopeChip({ label, clearLabel, onClear }: { label: string, clearLabel: string, onClear?: () => void }) {
  return (
    <span className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card pl-2.5 pr-1 font-medium text-foreground">
      {label}
      {onClear && (
        <button type="button" onClick={onClear} aria-label={clearLabel} title={clearLabel} className="grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      )}
    </span>
  )
}
