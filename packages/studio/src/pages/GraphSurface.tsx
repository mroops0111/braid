import type { EdgeId, NodeId } from '@braidhq/schema'
import type { GraphDataSource } from '@/components/graph/GraphDataSource'
import type { GraphView } from '@/components/graph/GraphToolbar'
import { useCallback, useState } from 'react'
import { FocusToggle, ViewToggle } from '@/components/graph/GraphToolbar'
import { GraphMap } from '@/components/graph/map/GraphMap'
import { useFocusedSelection } from '@/components/graph/useFocusedSelection'
import { optional } from '@/lib/optional'
import { GraphTablePage } from './GraphTable'

export type { GraphView } from '@/components/graph/GraphToolbar'

export interface GraphSurfaceProps {
  workspaceId: string
  /**
   * Optional preview source (proposal diff overlay).
   * Omit to render the live workspace snapshot via the internal fetch.
   */
  source?: GraphDataSource
  /**
   * The surface is fully controlled.
   * The parent owns `view`, `selectedNodeId`, `selectedEdgeId`, and `focusMode`,
   * so a page-level toolbar or section header can drive them.
   * Node and edge selection are mutually exclusive, so setting one should clear the other in the parent's setter pair.
   */
  view: GraphView
  selectedNodeId: NodeId | null
  onSelectNode: (id: NodeId | null) => void
  selectedEdgeId: EdgeId | null
  onSelectEdge: (id: EdgeId | null) => void
  /** Narrows the Table to the selection's neighbourhood. The Map dims the rest instead, so it ignores this. */
  focusMode: boolean
  /**
   * Bumped by a caller that arrived from outside, such as a reference tag,
   * to pan the map onto the current selection.
   * A plain selection change cannot stand in for it, since a direct click on the map changes the same value,
   * and auto-panning on those felt twitchy.
   */
  centerRequest?: number
  /** Table only: marks the nodes a proposal adds, when they are few enough to stand out. */
  emphasizeAdded?: boolean
  /** Nodes somebody arrived to look at, marked in place on the map. */
  spotlightIds?: readonly NodeId[]
  /** Set when somebody asked to see the drift, so the map opens its drift drawer on arrival. */
  driftRequested?: boolean
  /** Called once the map has opened the drawer, so the request is not repeated on the next visit. */
  onDriftOpened?: () => void
  onStartBootstrap?: () => void
  /** Opens the command palette's node search, offered from the map's controls and the table's band. */
  onOpenSearch?: () => void
}

/**
 * Renders the Map or the Table, for the same shared node, edge, and focus state.
 * Toolbar placement is left to the consumer.
 * See {@link GraphSurfaceActions} for the canonical view switch.
 */
export function GraphSurface({
  workspaceId,
  source,
  spotlightIds,
  view,
  selectedNodeId,
  onSelectNode,
  selectedEdgeId,
  onSelectEdge,
  focusMode,
  centerRequest,
  emphasizeAdded,
  driftRequested,
  onDriftOpened,
  onStartBootstrap,
  onOpenSearch,
}: GraphSurfaceProps) {
  const table = (
    <GraphTablePage
      workspaceId={workspaceId}
      {...optional({ source, emphasizeAdded, onOpenSearch })}
      selectedNodeId={selectedNodeId}
      onSelectNode={onSelectNode}
      selectedEdgeId={selectedEdgeId}
      onSelectEdge={onSelectEdge}
      focusMode={focusMode}
    />
  )
  // The map reads the live model only, and a narrowed source is the Table's way of showing an arrival.
  if (view === 'map' && !source) {
    return (
      <GraphMap
        workspaceId={workspaceId}
        {...optional({ centerRequest, spotlightIds, driftRequested, onDriftOpened, onStartBootstrap, onOpenSearch })}
        selectedNodeId={selectedNodeId}
        onSelectNode={onSelectNode}
        selectedEdgeId={selectedEdgeId}
        onSelectEdge={onSelectEdge}
        fallback={table}
      />
    )
  }
  return table
}

/**
 * A set of nodes somebody arrived to look at, and what sent them.
 *
 * Held rather than applied, because arriving and narrowing are two different asks.
 * Arriving wants the nodes findable in context, narrowing wants only them,
 * and a reader who has just landed cannot want the second before the first.
 */
export interface GraphArrival {
  readonly origin: string
  readonly ids: readonly NodeId[]
  /** The surface the reader came from, so the arrival bar can take them back to it. */
  readonly from?: string
}

/** Hook bundling the shared state pages typically hoist for the surface. */

export function useGraphSurfaceState(initialView: GraphView = 'map') {
  const [view, setView] = useState<GraphView>(initialView)
  const selection = useFocusedSelection()
  // A counter, not a boolean, so two arrivals at the same node both pan.
  const [centerRequest, setCenterRequest] = useState(0)
  const requestCenter = useCallback(() => setCenterRequest(current => current + 1), [])
  // Null when the reader is browsing rather than arriving from somewhere.
  const [arrival, setArrivalState] = useState<GraphArrival | null>(null)
  // Landing narrowed, the way a proposal preview opens on its diff, rather than on the whole model.
  // Somebody who followed a document here came for its nodes,
  // and finding a ring among a thousand is work they did not ask for.
  // Widening is one press away once they want the context.
  const [narrowed, setNarrowed] = useState(true)
  // A flag rather than a counter, cleared by the map once it has opened the drawer,
  // since the map mounts afresh on every visit and a counter would reopen the drawer each time.
  const [driftRequested, setDriftRequested] = useState(false)
  const requestDrift = useCallback(() => setDriftRequested(true), [])
  const clearDriftRequest = useCallback(() => setDriftRequested(false), [])
  const setArrival = useCallback((next: GraphArrival) => {
    setArrivalState(next)
    setNarrowed(true)
  }, [])
  const clearArrival = useCallback(() => {
    setArrivalState(null)
    setNarrowed(true)
  }, [])
  return {
    view,
    setView,
    ...selection,
    centerRequest,
    requestCenter,
    arrival,
    setArrival,
    clearArrival,
    narrowed,
    setNarrowed,
    driftRequested,
    requestDrift,
    clearDriftRequest,
  }
}

/**
 * The canonical view switch, with Focus beside it in both views:
 * a node focused on the map opens the table narrowed to its neighbourhood.
 */
export function GraphSurfaceActions({ view, onViewChange, focusMode, onFocusChange, hasSelection }: {
  view: GraphView
  onViewChange: (v: GraphView) => void
  focusMode: boolean
  onFocusChange: (next: boolean) => void
  hasSelection: boolean
}) {
  // Shared by both views, as it always was: a node picked and focused on the map opens the table narrowed to its neighbourhood.
  return (
    <div className="flex items-center gap-1.5 md:gap-2">
      <FocusToggle active={focusMode} disabled={!hasSelection} onChange={onFocusChange} />
      <ViewToggle view={view} onChange={onViewChange} />
    </div>
  )
}
