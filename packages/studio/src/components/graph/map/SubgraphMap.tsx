import type { ChangeKind, EdgeId, GraphEdge, GraphNode, NodeId } from '@braidhq/schema'
import type { ZoomBehavior } from 'd3-zoom'
import type { GraphDataSource } from '../GraphDataSource'
import { NODE_REFERENCE_KIND } from '@braidhq/schema'
import { select } from 'd3-selection'
import { zoom, zoomIdentity } from 'd3-zoom'
import { Maximize, Minus, Plus } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useReferencePeek } from '@/components/references/ReferencePeek'
import { useGraphNavigation } from '@/lib/useGraphNavigation'
import { cn } from '@/lib/utils'
import { unacknowledgedDrifts } from '../drift'
import { PaletteProvider, usePalette } from '../usePalette'
import { cardTitle, layoutRegion } from './layout'
import { curve, MapNode, NODE_H, NODE_W } from './MapNode'
import { useFontsReady } from './measure'

/** The smallest a slice is drawn before it scrolls instead, which keeps the 9.5px type label above 8.5px. */
const MIN_SCALE = 0.9
/** How far a framed slice zooms out to fit, and in past its natural size. */
const ZOOM_EXTENT: [number, number] = [0.2, 2.5]
/** The room a fit leaves round the slice, and clear of the zoom controls at the bottom left. */
const FIT_PAD = 16
const CONTROLS_CLEARANCE = 52
/** The zoom controls' column, three 36px buttons, with a little air above it. */
const CONTROLS_HEIGHT = 120

interface SubgraphMapProps {
  workspaceId: string
  source: GraphDataSource
  /** Mark the nodes a pending proposal adds, when they are few enough to stand out. */
  emphasizeAdded: boolean
  /**
   * Draw the slice as a diff: every change the source's `diff` records is marked, with a key above.
   * `removed` holds what the change took away, read from the snapshot before it,
   * since the source, being the snapshot after, no longer has it.
   */
  changes?: { readonly removed: { readonly nodes: readonly GraphNode[], readonly edges: readonly GraphEdge[] } }
  /**
   * Fill the parent's box, fitted to it, with pan, zoom and fit controls as the graph map has.
   * Without it the slice is drawn at its natural size in the reading column, as an answer draws it.
   */
  framed?: boolean
  /** Width in px of a panel laid over the box's right edge, which a fit leaves out of the room it fits into. */
  coveredRight?: number
  /** Selecting a node or an edge here, rather than opening a node in the peek. */
  selectedNodeId?: NodeId | null
  selectedEdgeId?: EdgeId | null
  onSelectNode?: (id: NodeId | null) => void
  onSelectEdge?: (id: EdgeId | null) => void
}

/**
 * What a diff slice draws: the source's nodes and edges, with what was removed put back in from before the change.
 * A removed edge is drawn only when both its ends are, so it never points at nothing.
 */
export function withRemoved(source: Pick<GraphDataSource, 'nodes' | 'edges'>, changes: SubgraphMapProps['changes']): { nodes: readonly GraphNode[], edges: readonly GraphEdge[] } {
  if (!changes)
    return source
  const nodeIds = new Set<string>(source.nodes.map(node => node.id))
  const nodes = [...source.nodes, ...changes.removed.nodes.filter(node => !nodeIds.has(node.id))]
  const drawn = new Set<string>(nodes.map(node => node.id))
  const edgeIds = new Set<string>(source.edges.map(edge => edge.id))
  const edges = [...source.edges, ...changes.removed.edges.filter(edge => !edgeIds.has(edge.id) && drawn.has(edge.fromNodeId) && drawn.has(edge.toNodeId))]
  return { nodes, edges }
}

/**
 * A slice of the graph drawn as the map draws a region: the same node plates, left to right.
 * An answer cites a dozen nodes at most, so there the slice fits the reading column and scrolls sideways past it.
 * A node opens in the peek beside the answer, as a node tag in the prose does, so the reader keeps their place.
 * Without a peek it opens on the map instead.
 *
 * Framed, as a proposal or a commit draws its change, the slice fills its box, fitted to what of it is in view,
 * with the graph map's pan, zoom and fit, and a caller may take node and edge selection to open their detail.
 */
export function SubgraphMap(props: SubgraphMapProps) {
  const palette = usePalette(props.workspaceId)
  return (
    <PaletteProvider value={palette}>
      <SubgraphMapInner {...props} palette={palette} />
    </PaletteProvider>
  )
}

function SubgraphMapInner({ source, emphasizeAdded, changes, palette, framed = false, coveredRight = 0, selectedNodeId = null, selectedEdgeId = null, onSelectNode, onSelectEdge }: SubgraphMapProps & { palette: ReturnType<typeof usePalette> }) {
  const { t } = useTranslation()
  const graph = useGraphNavigation()
  const peek = useReferencePeek()
  const fontsReady = useFontsReady()
  const arrow = `subgraph-arrow-${useId().replace(/:/g, '')}`
  const drawn = useMemo(() => withRemoved(source, changes), [source, changes])
  const removedIds = useMemo(() => new Set<string>([
    ...(changes?.removed.nodes ?? []).map(node => node.id),
    ...(changes?.removed.edges ?? []).map(edge => edge.id),
  ]), [changes])
  const changeOf = (id: string, kind: 'nodes' | 'edges'): ChangeKind | undefined => {
    if (!changes)
      return undefined
    const recorded = kind === 'nodes' ? source.diff?.nodes.get(id as GraphNode['id']) : source.diff?.edges.get(id as GraphEdge['id'])
    return recorded ?? (removedIds.has(id) ? 'removed' : undefined)
  }
  const laid = useMemo(() => layoutRegion(
    drawn.nodes.map(node => ({ id: node.id, w: NODE_W, h: NODE_H })),
    drawn.edges.map(edge => ({ id: edge.id, from: edge.fromNodeId, to: edge.toNodeId })),
  ), [drawn])
  const byId = useMemo(() => new Map<string, GraphNode>(drawn.nodes.map(node => [node.id, node])), [drawn])

  const readingOrder = useMemo(() => [...drawn.nodes].sort((a, b) => {
    const pa = laid.positions.get(a.id)
    const pb = laid.positions.get(b.id)
    return (pa?.x ?? 0) - (pb?.x ?? 0) || (pa?.y ?? 0) - (pb?.y ?? 0)
  }), [drawn, laid])

  // ---------- pan and zoom, when framed ----------
  const visible = fontsReady && drawn.nodes.length > 0
  const svgRef = useRef<SVGSVGElement>(null)
  const viewportRef = useRef<SVGGElement>(null)
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  // Set once the reader pans or zooms, so a resize no longer takes their place away from them.
  const moved = useRef(false)

  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!framed || !visible || !svg)
      return
    const behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent(ZOOM_EXTENT)
      .on('zoom', (event: { transform: { toString: () => string }, sourceEvent: unknown }) => {
        viewportRef.current?.setAttribute('transform', event.transform.toString())
        if (event.sourceEvent)
          moved.current = true
      })
    zoomRef.current = behaviour
    select(svg).call(behaviour).on('dblclick.zoom', null)
    return () => {
      select(svg).on('.zoom', null)
    }
  }, [framed, visible])

  /** Fits the whole slice into what of the box is not under a panel, never past its natural size. */
  const fit = useCallback(() => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour)
      return
    const { width, height } = svg.getBoundingClientRect()
    if (width === 0 || height === 0)
      return
    // A panel as wide as the box leaves nothing to fit into, so the slice is fitted to the box behind it.
    const room = width - coveredRight > 160 ? width - coveredRight : width
    const scaleFor = (left: number): number => Math.max(ZOOM_EXTENT[0], Math.min(1, (room - left - FIT_PAD) / laid.width, (height - FIT_PAD * 2) / laid.height))
    // The zoom controls stand at the bottom left, so the slice keeps clear of them only when it reaches down that far.
    const reachesControls = (k: number): boolean => (height + laid.height * k) / 2 > height - CONTROLS_HEIGHT
    const left = reachesControls(scaleFor(FIT_PAD)) ? CONTROLS_CLEARANCE : FIT_PAD
    const k = scaleFor(left)
    const x = left + Math.max(0, (room - left - FIT_PAD - laid.width * k) / 2)
    const y = Math.max(FIT_PAD, (height - laid.height * k) / 2)
    moved.current = false
    select(svg).call(behaviour.transform, zoomIdentity.translate(x, y).scale(k))
  }, [coveredRight, laid])

  // Fits on arrival, whenever what is drawn changes, and when a panel opens or closes over the right edge.
  useLayoutEffect(() => {
    if (framed && visible)
      fit()
  }, [framed, visible, fit])

  // A resized box refits until the reader has moved the slice themselves.
  useEffect(() => {
    const svg = svgRef.current
    if (!framed || !visible || !svg)
      return
    const observer = new ResizeObserver(() => {
      if (!moved.current)
        fit()
    })
    observer.observe(svg)
    return () => observer.disconnect()
  }, [framed, visible, fit])

  // An empty slice has no layout to size, as while a diff is still loading.
  if (!visible)
    return null

  const selectable = onSelectNode !== undefined
  const activateNode = (id: NodeId): void => {
    if (onSelectNode) {
      onSelectEdge?.(null)
      onSelectNode(id === selectedNodeId ? null : id)
      return
    }
    if (peek)
      peek.open({ kind: NODE_REFERENCE_KIND, id })
    else
      graph?.focusNode(id)
  }
  const activateEdge = (id: EdgeId): void => {
    onSelectNode?.(null)
    onSelectEdge?.(id === selectedEdgeId ? null : id)
  }
  const selectedEdge = selectedEdgeId ? drawn.edges.find(edge => edge.id === selectedEdgeId) : undefined

  const key = changes && (
    // The key names each mark once, so a dashed or coloured rule is read as a change rather than as a type.
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground', framed ? 'shrink-0 pb-2' : 'mb-2')}>
      {(['added', 'updated', 'removed'] as const).map(kind => (
        <li key={kind} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              'h-2.5 w-4 rounded-xs border-2',
              kind === 'added' && 'border-dashed border-success',
              kind === 'updated' && 'border-info',
              kind === 'removed' && 'border-dashed border-danger bg-danger-muted',
            )}
          />
          {t(`graph.table.change.${kind}`)}
        </li>
      ))}
    </ul>
  )

  const drawing = (
    <>
      <defs>
        <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0L10 5L0 10z" className="fill-muted-foreground" />
        </marker>
      </defs>
      <g>
        {drawn.edges.map((edge) => {
          const points = laid.routes.get(edge.id)
          if (!points)
            return null
          const change = changeOf(edge.id, 'edges')
          const picked = edge === selectedEdge
          const hot = picked || (selectedNodeId !== null && (edge.fromNodeId === selectedNodeId || edge.toNodeId === selectedNodeId))
          const d = curve(points)
          const line = <path className={cn('map-edge', change === 'added' && 'added', change === 'removed' && 'removed', hot && 'hot', onSelectEdge && 'group-hover:[stroke-opacity:0.9] group-hover:[stroke:var(--rule)] group-focus-visible:[stroke:var(--foreground)] group-focus-visible:[stroke-width:2.5px]', picked && '[stroke-opacity:1] [stroke-width:2.5px]')} d={d} markerEnd={`url(#${arrow})`} />
          if (!onSelectEdge)
            return <g key={edge.id}>{line}</g>
          const name = `${palette.edgeLabel(edge.type)}: ${byId.get(edge.fromNodeId)?.name ?? edge.fromNodeId} → ${byId.get(edge.toNodeId)?.name ?? edge.toNodeId}`
          return (
            <g
              key={edge.id}
              role="button"
              tabIndex={0}
              aria-pressed={picked}
              aria-label={name}
              className="group"
              onClick={(event) => {
                event.stopPropagation()
                activateEdge(edge.id)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  activateEdge(edge.id)
                }
              }}
            >
              <title>{name}</title>
              {/* The selection wears the map's "you are here" halo, held off the ink line by a gap of canvas. */}
              {picked && (
                <>
                  <path d={d} className="fill-none [stroke-linecap:round] [stroke-width:10px] [stroke:var(--signal)]" />
                  <path d={d} className="fill-none [stroke-linecap:round] [stroke-width:5px] [stroke:var(--background)]" />
                </>
              )}
              {line}
              {/* A wide invisible stroke to aim at, since a 1.25px line is too thin to hit. */}
              <path d={d} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" />
            </g>
          )
        })}
      </g>
      <g>
        {/* Drawn in reading order, columns left to right and top to bottom, so Tab walks the slice as it reads. */}
        {readingOrder.map((node) => {
          const at = laid.positions.get(node.id)
          if (!at)
            return null
          const change = changeOf(node.id, 'nodes')
          return (
            <MapNode
              key={node.id}
              x={at.x - NODE_W / 2}
              y={at.y - NODE_H / 2}
              colors={[palette.nodeColor(node.type)]}
              kind="node"
              typeLabel={palette.nodeLabel(node.type)}
              title={cardTitle(node.name)}
              fullTitle={node.name}
              drift={unacknowledgedDrifts(node).length}
              selected={selectable && node.id === selectedNodeId}
              cited={false}
              dim={false}
              added={!changes && emphasizeAdded && source.diff?.nodes.get(node.id) === 'added'}
              {...(change ? { change } : {})}
              onActivate={() => activateNode(node.id)}
            />
          )
        })}
      </g>
    </>
  )

  if (!framed) {
    return (
      <div className="graph-map overflow-x-auto">
        {key}
        {/* Shrinks a little to fit the column, then scrolls sideways rather than shrink the names past reading. */}
        <svg
          viewBox={`0 0 ${laid.width} ${laid.height}`}
          className="block h-auto w-full"
          style={{ maxWidth: laid.width, minWidth: laid.width * MIN_SCALE }}
        >
          {drawing}
        </svg>
      </div>
    )
  }

  const zoomBy = (factor: number): void => {
    if (svgRef.current && zoomRef.current)
      select(svgRef.current).call(zoomRef.current.scaleBy, factor)
  }
  return (
    <div className="graph-map flex h-full min-h-0 flex-col">
      {key}
      <div className="relative min-h-0 flex-1">
        <svg
          ref={svgRef}
          className="absolute inset-0 block size-full cursor-grab touch-none active:cursor-grabbing"
          onClick={(event) => {
            // A press on the empty canvas puts the selection away, as it does on the graph map.
            if (event.target !== event.currentTarget)
              return
            onSelectNode?.(null)
            onSelectEdge?.(null)
          }}
        >
          <g ref={viewportRef}>{drawing}</g>
        </svg>
        <div className="absolute bottom-0 left-0 flex flex-col overflow-hidden rounded-md border border-border bg-card shadow-sm">
          {[
            { label: t('graph.map.zoomIn'), icon: Plus, run: () => zoomBy(1.25) },
            { label: t('graph.map.zoomOut'), icon: Minus, run: () => zoomBy(0.8) },
            { label: t('graph.map.fit'), icon: Maximize, run: fit },
          ].map((control, index, all) => (
            <button
              key={control.label}
              type="button"
              title={control.label}
              aria-label={control.label}
              onClick={() => control.run()}
              className={cn('grid size-9 place-items-center text-muted-foreground hover:bg-accent hover:text-foreground', index < all.length - 1 && 'border-b border-border')}
            >
              <control.icon className="size-3.5" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
