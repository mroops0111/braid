import type { EdgeId, NodeId, NodeTypeId } from '@braidhq/schema'
import type { GraphDataSource } from '@/components/graph/GraphDataSource'
import type { GraphView } from '@/components/graph/GraphToolbar'
import { Search } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FocusToggle, ViewToggle } from '@/components/graph/GraphToolbar'
import { FocusedMap } from '@/components/graph/map/FocusedMap'
import { GraphMap } from '@/components/graph/map/GraphMap'
import { useRegions } from '@/components/graph/map/useRegions'
import { UnitNetworkView } from '@/components/graph/units/UnitNetworkView'
import { useFocusedSelection } from '@/components/graph/useFocusedSelection'
import { optional } from '@/lib/optional'
import { GraphTablePage, type TableScope } from './GraphTable'

const NO_HIDDEN_TYPES: ReadonlySet<NodeTypeId> = new Set()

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
   * The parent owns `view`, `selectedNodeId`, `selectedEdgeId`, and `focusTarget`,
   * so a page-level toolbar or section header can drive them.
   * Node and edge selection are mutually exclusive, so setting one should clear the other in the parent's setter pair.
   */
  view: GraphView
  selectedNodeId: NodeId | null
  onSelectNode: (id: NodeId | null) => void
  selectedEdgeId: EdgeId | null
  onSelectEdge: (id: EdgeId | null) => void
  /** The node Focus narrows both views to, from `useFocusedSelection`; null shows the whole graph. */
  focusTarget: NodeId | null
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
  /** The map's open region and hidden types, shared with the table so both views show the same nodes. */
  region?: NodeId | null
  onRegionChange?: (region: NodeId | null) => void
  hiddenTypes?: ReadonlySet<NodeTypeId>
  onHiddenTypesChange?: (types: ReadonlySet<NodeTypeId>) => void
  /** The unit open in the Units view, keyed as the unit network keys it. */
  selectedUnit?: string | null
  onSelectUnit?: (key: string | null) => void
  /** Opens one unit in the Units view, from a node the unit's evidence lies behind. */
  onOpenUnit?: (key: string) => void
  /** Shows a set of nodes on the map, as a unit's own slice of the graph. */
  onOpenNodes?: (ids: readonly NodeId[], origin: string) => void
}

/**
 * Renders the Map, the Table, or the Units view, for the same shared node, edge, and focus state.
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
  focusTarget,
  centerRequest,
  emphasizeAdded,
  driftRequested,
  onDriftOpened,
  onStartBootstrap,
  region,
  onRegionChange,
  hiddenTypes,
  onHiddenTypesChange,
  selectedUnit,
  onSelectUnit,
  onOpenUnit,
  onOpenNodes,
}: GraphSurfaceProps) {
  const regions = useRegions(workspaceId)
  // The table reads the live graph through the map's scope. A narrowed source is already its own scope.
  // Focus draws from the whole graph, as the map does under it, so the region does not narrow it further.
  const scope = useMemo<TableScope | undefined>(() => {
    if (source || focusTarget || (!region && (hiddenTypes?.size ?? 0) === 0))
      return undefined
    const members = region ? new Set<NodeId>([region, ...(regions?.index.members.get(region) ?? [])]) : undefined
    return {
      ...(region ? { regionName: regions?.byId.get(region)?.name ?? region } : {}),
      ...(members ? { memberIds: members } : {}),
      hiddenTypes: hiddenTypes ?? NO_HIDDEN_TYPES,
    }
  }, [source, focusTarget, region, hiddenTypes, regions])
  const table = (
    <GraphTablePage
      workspaceId={workspaceId}
      {...optional({ source, emphasizeAdded })}
      {...(scope ? { scope } : {})}
      {...(onRegionChange ? { onClearRegion: () => onRegionChange(null) } : {})}
      {...(onHiddenTypesChange ? { onShowAllTypes: () => onHiddenTypesChange(NO_HIDDEN_TYPES) } : {})}
      selectedNodeId={selectedNodeId}
      onSelectNode={onSelectNode}
      selectedEdgeId={selectedEdgeId}
      onSelectEdge={onSelectEdge}
      focusTarget={focusTarget}
      {...(source ? {} : optional({ onOpenUnit }))}
    />
  )
  // Units are read off the live workspace, so a preview source has no network of its own and keeps the table.
  if (view === 'units' && !source && onSelectUnit && onOpenNodes) {
    return (
      <UnitNetworkView
        workspaceId={workspaceId}
        selectedUnit={selectedUnit ?? null}
        onSelectUnit={onSelectUnit}
        onOpenNodes={onOpenNodes}
      />
    )
  }
  // The map reads the live model only, and a narrowed source is the Table's way of showing an arrival.
  if (view === 'map' && !source && focusTarget) {
    return (
      <FocusedMap
        workspaceId={workspaceId}
        target={focusTarget}
        selectedNodeId={selectedNodeId}
        onSelectNode={onSelectNode}
        selectedEdgeId={selectedEdgeId}
        onSelectEdge={onSelectEdge}
        {...optional({ onOpenUnit })}
      />
    )
  }
  if (view === 'map' && !source) {
    return (
      <GraphMap
        workspaceId={workspaceId}
        {...optional({ centerRequest, spotlightIds, driftRequested, onDriftOpened, onStartBootstrap, region, onRegionChange, hiddenTypes, onHiddenTypesChange, onOpenUnit })}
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
  // The map's open region and the types its legend hides, held here so the table shows the same nodes.
  const [mapRegion, setMapRegion] = useState<NodeId | null>(null)
  const [hiddenTypes, setHiddenTypes] = useState<ReadonlySet<NodeTypeId>>(NO_HIDDEN_TYPES)
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null)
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
    mapRegion,
    setMapRegion,
    hiddenTypes,
    setHiddenTypes,
    selectedUnit,
    setSelectedUnit,
  }
}

/**
 * The canonical view switch, with Focus beside it in both views:
 * a node focused on the map opens the table narrowed to its neighbourhood.
 */
export function GraphSurfaceActions({ view, onViewChange, focusMode, onFocusChange, hasSelection, onOpenSearch }: {
  /** Opens the command palette, which finds nodes by name, the same from either view. */
  onOpenSearch?: () => void
  view: GraphView
  onViewChange: (v: GraphView) => void
  focusMode: boolean
  onFocusChange: (next: boolean) => void
  hasSelection: boolean
}) {
  // Shared by both views, as it always was: a node picked and focused on the map opens the table narrowed to its neighbourhood.
  return (
    <div className="flex items-center gap-1.5 md:gap-2">
      {onOpenSearch && <SearchNodesButton onOpen={onOpenSearch} />}
      {/* An action on the selection, so it appears with one, as an editor's contextual tools do, rather than sitting greyed out. */}
      {/* Focus narrows nodes, which the Units view does not draw. */}
      {(hasSelection || focusMode) && view !== 'units' && <FocusToggle active={focusMode} disabled={!hasSelection && !focusMode} onChange={onFocusChange} />}
      <ViewToggle view={view} onChange={onViewChange} />
    </div>
  )
}

/**
 * Search, set in the header where a reader looks for it, shaped like the field it opens rather than a bare icon.
 * The map and the table both search through the command palette, so they share this one control.
 */
function SearchNodesButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-keyshortcuts="Meta+K"
      aria-label={t('graph.toolbar.searchNodes')}
      className="flex h-8 items-center gap-2 rounded-md border border-border bg-card px-2.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground pointer-coarse:h-9 md:w-52"
    >
      <Search className="size-3.5 shrink-0" />
      <span className="flex-1 truncate text-left max-md:sr-only">{t('graph.toolbar.searchNodesPlaceholder')}</span>
      <kbd className="font-mono text-2xs max-md:hidden">⌘K</kbd>
    </button>
  )
}
