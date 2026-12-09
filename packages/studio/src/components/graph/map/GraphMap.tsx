import type { EdgeId, GraphEdge, GraphNode, NodeId, NodeTypeId } from '@braidhq/schema'
import type { ZoomBehavior } from 'd3-zoom'
import type { ReactNode } from 'react'
import type { OntologyPalette } from '../ontologyPalette'
import type { ImageFormat } from './exportImage'
import type { Placed, WeightedLink } from './layout'
import type { RegionIndex, Stack } from './regions'
import { localize } from '@braidhq/schema'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, zoomTransform } from 'd3-zoom'
import { Download, GitBranch, Maximize, Minus, Plus, Search, Shapes, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useLocale } from '@/lib/i18n'
import { useOntology } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { unacknowledgedDrifts } from '../drift'
import { EdgeDetailPanel } from '../EdgeDetailPanel'
import { useLiveGraphDataSource } from '../GraphDataSource'
import { formatLocation, NodeDetailPanel } from '../NodeDetailPanel'
import { detailAsideWidth, OVERLAY_ASIDE_CLASS } from '../styleTokens'
import { useNodeNeighbors } from '../useNodeNeighbors'
import { PaletteProvider, usePalette } from '../usePalette'
import { exportMapImage, imageStamp } from './exportImage'
import { backboneLinks, cardTitle, layoutOverview, layoutRegion, weightTiers, wrapText } from './layout'
import { alongRoute, BADGE_GAP, badgeSize, curve, DriftBadge, driftBadgeWidth, MapNode, NODE_H, NODE_W } from './MapNode'
import { measureText, SANS, useFontsReady } from './measure'
import { ancestorsOf, foldRegion, indexRegions, readHierarchy, regionLinks } from './regions'

/** Most nodes and stacks a region draws before its fold climbs a level. */
const BUDGET = 32
/** Fitting never shrinks text below this, a region wider than the pane scrolls instead. */
const MIN_FIT_ZOOM = 0.85
/**
 * The overview is a picture of the whole workspace, so it fits the pane further down than a region does.
 * Its cards stay legible as shapes and counts, and a region opens at a readable zoom.
 */
const MIN_OVERVIEW_ZOOM = 0.4
/** The zoom controls' column at the pane's left edge, which a framed focus keeps clear of. */
const CONTROLS_CLEARANCE = 64
/** Regions drawn beside a selection, beyond which the rest are counted. */
const MAX_ELSEWHERE = 5
const TIERS = [
  { fs: 12, lh: 15, pad: 10, stroke: 1.25, bar: 4, max: 140 },
  { fs: 14, lh: 18, pad: 13, stroke: 2, bar: 5, max: 170 },
  { fs: 16.5, lh: 21, pad: 16, stroke: 3, bar: 7, max: 200 },
] as const

export interface GraphMapProps {
  workspaceId: string
  selectedNodeId: NodeId | null
  onSelectNode: (id: NodeId | null) => void
  /** Edges are picked inside a region, where each one is drawn on its own. Node and edge selection exclude each other. */
  selectedEdgeId: EdgeId | null
  onSelectEdge: (id: EdgeId | null) => void
  centerRequest?: number
  spotlightIds?: readonly NodeId[]
  /** Opens the overview with the drift drawer open, then calls `onDriftOpened` so the request is spent. */
  driftRequested?: boolean
  onDriftOpened?: () => void
  /** Offered from the empty graph, so a fresh workspace finds the way to fill it. */
  onStartBootstrap?: () => void
  /** Opens the command palette on its node search, from the map's own controls. */
  onOpenSearch?: () => void
  /** Rendered instead when the graph has nodes but the ontology draws no regions from them. */
  fallback: ReactNode
}

/**
 * The graph read as a network map.
 *
 * Opens on the regions the ontology's container type draws, as cards weighted by how much sits inside,
 * joined by lines as thick as the edges between them.
 * Opening a region lays it out left to right and folds it by the ontology's hierarchy, so it fits a screen.
 * The detail drawer overlays the map, and selecting never moves the layout, only pans it clear of the drawer.
 */
export function GraphMap(props: GraphMapProps) {
  const palette = usePalette(props.workspaceId)
  return (
    <PaletteProvider value={palette}>
      <MapInner {...props} palette={palette} />
    </PaletteProvider>
  )
}

interface OverviewCard {
  readonly id: NodeId
  readonly name: string
  readonly lines: readonly string[]
  readonly tier: 0 | 1 | 2
  readonly w: number
  readonly h: number
  readonly size: number
  readonly drift: number
  readonly composition: ReadonlyArray<{ type: NodeTypeId, count: number }>
}

interface OverviewShape {
  readonly cards: readonly OverviewCard[]
  readonly links: readonly WeightedLink[]
  readonly backbone: ReadonlySet<WeightedLink>
  readonly positions: ReadonlyMap<string, Placed>
  readonly neighbours: ReadonlyMap<string, ReadonlySet<string>>
  readonly bounds: Bounds
}

interface RegionEdge {
  /** The graph edge's own id when drawn whole, and a synthetic one when it stands for edges folded into a stack. */
  readonly id: string
  /** Present only on an edge drawn whole, which is the only kind a reader can open. */
  readonly edge?: GraphEdge
  readonly from: string
  readonly to: string
  readonly label: string
}

function MapInner({ workspaceId, selectedNodeId, onSelectNode, selectedEdgeId, onSelectEdge, centerRequest = 0, spotlightIds, driftRequested = false, onDriftOpened, onStartBootstrap, onOpenSearch, fallback, palette }: GraphMapProps & { palette: OntologyPalette }) {
  const { t } = useTranslation()
  const { locale } = useLocale()
  const source = useLiveGraphDataSource(workspaceId)
  const { data: ontology } = useOntology(workspaceId)
  const fontsReady = useFontsReady()
  const { nodes, edges } = source

  const byId = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes])
  const edgeById = useMemo(() => new Map(edges.map(edge => [edge.id, edge])), [edges])
  const selectedEdge = selectedEdgeId ? edgeById.get(selectedEdgeId) ?? null : null
  const hierarchy = useMemo(() => readHierarchy(ontology?.nodeTypes ?? []), [ontology])
  const index = useMemo(() => indexRegions(nodes, edges, hierarchy), [nodes, edges, hierarchy])
  const typeOf = useCallback((id: NodeId) => byId.get(id)?.type, [byId])
  const driftCount = useCallback((id: NodeId) => {
    const node = byId.get(id)
    return node ? unacknowledgedDrifts(node).length : 0
  }, [byId])

  const [region, setRegion] = useState<NodeId | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<NodeId>>(() => new Set())
  const [hiddenTypes, setHiddenTypes] = useState<ReadonlySet<NodeTypeId>>(() => new Set())
  const [driftOpen, setDriftOpen] = useState(false)
  const [hover, setHover] = useState<NodeId | null>(null)
  // The nodes the next region frame should hold in view: an arrival's cited set, or one selected node.
  const pendingFocus = useRef<readonly NodeId[] | null>(null)
  // The regions an arrival that stays on the overview should frame, since they can sit apart on a map too wide to read whole.
  const pendingOverviewFocus = useRef<readonly NodeId[] | null>(null)

  const spotlight = useMemo(() => new Set(spotlightIds ?? []), [spotlightIds])
  const drawerOpen = Boolean(selectedNodeId && byId.has(selectedNodeId)) || selectedEdge !== null || driftOpen
  // The drawer as drawn, since its width changes with the breakpoint and the pointer,
  // and code that pans clear of it must agree.
  const drawerRef = useRef<HTMLElement>(null)
  const drawerWidth = useCallback((paneWidth: number): number => drawerRef.current?.getBoundingClientRect().width ?? detailAsideWidth(paneWidth), [])

  /** The ancestors of every cited node inside `home`, so opening a region shows what was cited rather than a stack. */
  const citedAncestors = useCallback((home: NodeId): Set<NodeId> => {
    const out = new Set<NodeId>()
    for (const id of spotlight) {
      if (index.regionOf.get(id) === home) {
        for (const ancestor of ancestorsOf(index, id))
          out.add(ancestor)
      }
    }
    return out
  }, [spotlight, index])

  // An arrival, such as the nodes an answer cited, opens the one region they share,
  // or stays on the overview with every region they touch marked.
  // Handled once per arrival, so a later data refresh does not pull the reader back.
  const handledArrival = useRef<readonly NodeId[] | undefined>(undefined)
  useEffect(() => {
    if (!spotlightIds || spotlightIds.length === 0 || handledArrival.current === spotlightIds || index.regions.length === 0)
      return
    handledArrival.current = spotlightIds
    const homes = new Set(spotlightIds.map(id => index.regionOf.get(id)).filter((home): home is NodeId => home !== undefined))
    const only = homes.size === 1 ? [...homes][0]! : null
    setRegion(only)
    setExpanded(only ? citedAncestors(only) : new Set())
    setHover(null)
    pendingFocus.current = only ? spotlightIds.filter(id => index.regionOf.get(id) === only) : null
    pendingOverviewFocus.current = only ? null : [...homes]
  }, [spotlightIds, index, citedAncestors])

  const arrivalSummary = useMemo(() => {
    if (spotlight.size === 0)
      return null
    const homes = new Set<NodeId>()
    let doubtful = 0
    for (const id of spotlight) {
      const home = index.regionOf.get(id)
      if (home)
        homes.add(home)
      if (driftCount(id) > 0)
        doubtful++
    }
    return { nodes: spotlight.size, regions: homes.size, drifted: doubtful }
  }, [spotlight, index, driftCount])

  // Arriving at a node from outside the map, by search, a link, or the drawer,
  // opens its region with its ancestors unfolded.
  useEffect(() => {
    if (!selectedNodeId)
      return
    const home = index.regionOf.get(selectedNodeId)
    if (!home)
      return
    const ancestors = ancestorsOf(index, selectedNodeId)
    if (home !== region) {
      setRegion(home)
      setExpanded(new Set(ancestors))
      setHover(null)
      pendingFocus.current = [selectedNodeId]
      return
    }
    setExpanded((current) => {
      if (ancestors.every(id => current.has(id) || id === home))
        return current
      pendingFocus.current = [selectedNodeId]
      return new Set([...current, ...ancestors])
    })
  }, [selectedNodeId, index, region])

  // An edge picked elsewhere, such as in the table, opens the region its source sits in, with both ends unfolded.
  useEffect(() => {
    if (!selectedEdge)
      return
    const home = index.regionOf.get(selectedEdge.fromNodeId) ?? index.regionOf.get(selectedEdge.toNodeId)
    if (!home)
      return
    const ends = [selectedEdge.fromNodeId, selectedEdge.toNodeId]
    const ancestors = ends.flatMap(id => index.regionOf.get(id) === home ? ancestorsOf(index, id) : [])
    if (home !== region) {
      setRegion(home)
      setExpanded(new Set(ancestors))
      setHover(null)
      pendingFocus.current = ends
      return
    }
    setExpanded((current) => {
      if (ancestors.every(id => current.has(id) || id === home))
        return current
      pendingFocus.current = ends
      return new Set([...current, ...ancestors])
    })
  }, [selectedEdge, index, region])

  useEffect(() => {
    if (!driftRequested)
      return
    setRegion(null)
    setExpanded(new Set())
    setDriftOpen(true)
    onDriftOpened?.()
  }, [driftRequested, onDriftOpened])

  useEffect(() => {
    if (centerRequest > 0 && selectedNodeId)
      pendingFocus.current = [selectedNodeId]
  }, [centerRequest, selectedNodeId])

  // ---------- overview ----------
  const overview = useMemo((): OverviewShape | null => {
    if (region || index.regions.length === 0)
      return null
    const sizes = index.regions.map(id => index.members.get(id)?.length ?? 0)
    const tierOf = weightTiers(sizes)
    const cards: OverviewCard[] = index.regions.map((id) => {
      const members = index.members.get(id) ?? []
      const tier = tierOf(members.length)
      const spec = TIERS[tier]
      // One weight at every tier. The tier's size carries the region's weight in the graph.
      const font = `600 ${spec.fs}px ${SANS}`
      const name = byId.get(id)?.name ?? id
      const drift = members.reduce((sum, member) => sum + driftCount(member), 0)
      const badge = drift > 0 ? driftBadgeWidth(drift, badgeSize(spec.fs)) + BADGE_GAP : 0
      const lines = wrapText(cardTitle(name), spec.max - badge, 2, font, measureText)
      const w = Math.max(70, Math.max(...lines.map(line => measureText(line, font))) + badge + spec.pad * 2)
      const h = lines.length * spec.lh + spec.pad * 1.4 + spec.bar + 6
      const counts = new Map<NodeTypeId, number>()
      for (const member of members) {
        const type = typeOf(member)
        if (type && type !== hierarchy.containerType)
          counts.set(type, (counts.get(type) ?? 0) + 1)
      }
      const composition = palette.sortNodeTypes([...counts.keys()]).map(type => ({ type, count: counts.get(type)! }))
      return { id, name, lines, tier, w, h, size: members.length, drift, composition }
    })
    const links: WeightedLink[] = regionLinks(index, edges).map(link => ({ a: link.a, b: link.b, weight: link.weight }))
    const backbone = backboneLinks(links)
    const positions = layoutOverview(cards, links, backbone)
    const neighbours = new Map<string, Set<string>>()
    for (const link of links) {
      for (const [x, y] of [[link.a, link.b], [link.b, link.a]] as const) {
        const set = neighbours.get(x)
        if (set)
          set.add(y)
        else
          neighbours.set(x, new Set([y]))
      }
    }
    const bounds = boundsOf(cards.map(card => ({ ...positions.get(card.id)!, w: card.w, h: card.h })), 20)
    return { cards, links, backbone, positions, neighbours, bounds }
    // fontsReady re-measures titles once the real face has loaded.
  }, [region, index, edges, byId, typeOf, driftCount, hierarchy, palette, fontsReady])

  // ---------- region ----------
  const regionView = useMemo(() => {
    if (!region)
      return null
    const folded = foldRegion(index, region, { typeOf, hiddenTypes, expanded, budget: BUDGET })
    const visible = new Set<string>(folded.visible)
    const stackOf = new Map<NodeId, Stack>()
    for (const stack of folded.stacks) {
      for (const id of stack.hidden)
        stackOf.set(id, stack)
    }
    // An edge into a folded node lands on the stack that holds it, so folding hides detail but never a connection.
    const endpoint = (id: NodeId): string | undefined => visible.has(id) ? id : stackOf.get(id)?.id
    const routed: RegionEdge[] = []
    const seen = new Set<string>()
    for (const edge of edges) {
      const from = endpoint(edge.fromNodeId)
      const to = endpoint(edge.toNodeId)
      if (!from || !to || from === to)
        continue
      const key = `${from}\u0000${to}`
      if (seen.has(key))
        continue
      seen.add(key)
      const direct = from === edge.fromNodeId && to === edge.toNodeId
      routed.push(direct ? { id: edge.id, edge, from, to, label: palette.edgeLabel(edge.type) } : { id: `folded:${key}`, from, to, label: '' })
    }
    for (const stack of folded.stacks) {
      const key = `${stack.parent}\u0000${stack.id}`
      if (!seen.has(key))
        routed.push({ id: `fold:${stack.id}`, from: stack.parent, to: stack.id, label: '' })
    }
    const boxes = [...folded.visible, ...folded.stacks.map(stack => stack.id)].map(id => ({ id, w: NODE_W, h: NODE_H }))
    const laid = layoutRegion(boxes, routed)
    return { folded, stackOf, edges: routed, laid }
  }, [region, index, typeOf, hiddenTypes, expanded, edges, palette])

  // Neighbours of the selection in other regions, grouped by region, drawn as boxes past the right edge.
  const elsewhere = useMemo(() => {
    if (!region || !selectedNodeId || !regionView?.laid.positions.has(selectedNodeId))
      return []
    const counts = new Map<NodeId, number>()
    for (const edge of edges) {
      const other = edge.fromNodeId === selectedNodeId ? edge.toNodeId : edge.toNodeId === selectedNodeId ? edge.fromNodeId : null
      if (!other)
        continue
      const otherType = typeOf(other)
      const home = index.regionOf.get(other)
      if (home && home !== region && otherType && !hiddenTypes.has(otherType))
        counts.set(home, (counts.get(home) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count }))
  }, [region, selectedNodeId, regionView, edges, index, typeOf, hiddenTypes])

  // ---------- pan and zoom ----------
  // The empty graph and the fallback draw no map, so the zoom is set up again once the map itself mounts.
  const isEmpty = !source.isLoading && nodes.length === 0
  const hasNoRegions = !source.isLoading && Boolean(ontology) && index.regions.length === 0
  const drawsMap = !isEmpty && !hasNoRegions
  const svgRef = useRef<SVGSVGElement>(null)
  const viewportRef = useRef<SVGGElement>(null)
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)

  // A layout effect, so the behaviour exists before the first fit below runs in the same commit.
  // Otherwise a map that mounts with its data already cached is never fitted.
  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg)
      return
    const behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.15, 2.5])
      .on('zoom', (event: { transform: { toString: () => string } }) => {
        viewportRef.current?.setAttribute('transform', event.transform.toString())
      })
    zoomRef.current = behaviour
    select(svg).call(behaviour).on('dblclick.zoom', null)
    return () => {
      select(svg).on('.zoom', null)
    }
  }, [drawsMap])

  /**
   * Frames the open region in the room the drawer leaves, at one zoom for the whole region so text never drops below MIN_FIT_ZOOM.
   * An axis the region fits is centred. On one it does not, the focus is centred,
   * or with no focus the region's own node, which the layout puts at the start of its fan,
   * and the clamp keeps the layout's edge from coming away from the pane's edge.
   */
  const frameRegion = useCallback((focus: readonly NodeId[] | null) => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour || !regionView)
      return
    const { width, height } = svg.getBoundingClientRect()
    const drawer = drawerOpen ? drawerWidth(width) : 0
    // A full-width drawer leaves nothing to frame into, so the region is framed in the whole pane behind it.
    const room = width - drawer > 120 ? width - drawer : width
    const pad = 40
    const { width: w, height: h, positions } = regionView.laid
    const points = (focus ?? [])
      .map(id => positions.get(id) ?? positions.get(regionView.stackOf.get(id)?.id ?? ''))
      .filter((point): point is Placed => point !== undefined)
    const span = (values: number[], size: number): [number, number] | null =>
      values.length > 0 ? [Math.min(...values) - size / 2, Math.max(...values) + size / 2] : null
    const focusX = span(points.map(point => point.x), NODE_W)
    const focusY = span(points.map(point => point.y), NODE_H)
    // A focus is framed whole, clear of the zoom controls, even where that takes the zoom under the region's floor,
    // since an arrival that cuts off what was cited has not shown it.
    const clearance = focusX ? CONTROLS_CLEARANCE - pad / 2 : 0
    const regionK = clamp(Math.min((room - pad) / w, (height - pad) / h), MIN_FIT_ZOOM, 1)
    const focusK = focusX && focusY
      ? Math.max(Math.min((room - clearance - pad) / (focusX[1] - focusX[0]), (height - pad) / (focusY[1] - focusY[0])), MIN_OVERVIEW_ZOOM)
      : regionK
    const k = Math.min(regionK, focusK)
    const place = (space: number, extent: number, target: [number, number] | null, fallback: number): number => {
      if (extent * k <= space - pad)
        return (space - extent * k) / 2
      const centred = target ? space / 2 - ((target[0] + target[1]) / 2) * k : fallback
      return clamp(centred, space - pad / 2 - extent * k, pad / 2)
    }
    const root = region ? positions.get(region) : undefined
    const x = clearance + place(room - clearance, w, focusX, pad / 2)
    const y = place(height, h, focusY ?? (root ? [root.y, root.y] : null), pad / 2)
    select(svg).call(behaviour.transform, zoomIdentity.translate(x, y).scale(k))
  }, [regionView, region, drawerOpen, drawerWidth])

  /**
   * Fits the whole overview, or with a focus frames just those regions' cards,
   * which on a wide pane is a readable zoom a workspace with many regions could otherwise shrink past reading.
   */
  const frameOverview = useCallback((focus: readonly NodeId[] | null) => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour || !overview)
      return
    const { width, height } = svg.getBoundingClientRect()
    const pad = 40
    const focused = focus
      ? overview.cards.filter(card => focus.includes(card.id)).map(card => ({ ...overview.positions.get(card.id)!, w: card.w, h: card.h }))
      : []
    const b = focused.length > 0 ? boundsOf(focused, 20) : overview.bounds
    // A focus is framed whole and clear of the zoom controls at the left edge, since an arrival that cuts off a cited region has not shown it.
    const left = focused.length > 0 ? CONTROLS_CLEARANCE : pad
    const room = width - left - pad
    // A focus stops at full size, so the regions around it stay in view as context.
    const k = clamp(Math.min(room / b.w, (height - pad * 2) / b.h), MIN_OVERVIEW_ZOOM, focused.length > 0 ? 1 : 1.2)
    select(svg).call(behaviour.transform, zoomIdentity.translate(left + room / 2 - k * (b.x + b.w / 2), height / 2 - k * (b.y + b.h / 2)).scale(k))
  }, [overview])

  const fit = useCallback(() => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour)
      return
    if (regionView) {
      frameRegion(null)
      return
    }
    if (overview)
      frameOverview(null)
  }, [regionView, overview, frameRegion, frameOverview])

  // Fits when what is drawn changes in kind, such as another region, the overview, or a type shown or hidden.
  // Opening a stack or selecting a node does not refit, so the reader's place on the map holds.
  // Regions can arrive after the nodes, when the ontology that draws them loads second.
  const fitKey = `${region ?? ''}|${[...hiddenTypes].join(',')}|${fontsReady}|${nodes.length > 0}|${index.regions.length > 0}|${drawsMap}`
  useLayoutEffect(() => {
    fit()
  }, [fitKey])

  // A window resized by more than a quarter refits, unless a node is selected and the reader's place matters more.
  const fittedWidth = useRef(0)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg)
      return
    fittedWidth.current = svg.clientWidth
    const observer = new ResizeObserver(() => {
      const width = svg.clientWidth
      if (selectedNodeId || fittedWidth.current === 0 || Math.abs(width - fittedWidth.current) / fittedWidth.current < 0.25)
        return
      fittedWidth.current = width
      fit()
    })
    observer.observe(svg)
    return () => observer.disconnect()
  }, [fit, selectedNodeId])

  useLayoutEffect(() => {
    const regions = pendingOverviewFocus.current
    if (regions && overview) {
      pendingOverviewFocus.current = null
      frameOverview(regions)
    }
    const targets = pendingFocus.current
    if (!targets || !regionView)
      return
    if (targets.some(id => regionView.laid.positions.has(id) || regionView.stackOf.has(id))) {
      pendingFocus.current = null
      frameRegion(targets)
    }
  })

  /**
   * Pans, never zooms, when the selection and the room to its right would sit under the drawer.
   * A node keeps room for its right-hand neighbours, and an edge for both its ends.
   * The selection itself always stays in view, so a wide pane never pans it off the left to make room beside it.
   */
  const keepClear = useCallback((ids: readonly string[], reach: number) => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    const points = ids.map(id => regionView?.laid.positions.get(id)).filter((point): point is Placed => point !== undefined)
    if (!svg || !behaviour || points.length === 0)
      return
    const transform = zoomTransform(svg)
    const leftmost = Math.min(...points.map(point => point.x)) - NODE_W / 2
    const rightmost = Math.max(...points.map(point => point.x)) + NODE_W / 2
    const right = transform.applyX(rightmost + reach)
    const left = transform.applyX(leftmost)
    const paneWidth = svg.getBoundingClientRect().width
    const limit = paneWidth - drawerWidth(paneWidth) - 24
    // A full-width drawer leaves nothing to pan into, so the map holds still behind it.
    if (limit <= 0)
      return
    const ownRight = transform.applyX(rightmost)
    const shift = right > limit ? Math.min(right - limit, left - 24) : 0
    // Room beside it or not, the selection's own right edge clears the drawer.
    const needed = Math.max(shift, Math.min(ownRight - limit, left - 24))
    if (needed > 0)
      select(svg).call(behaviour.translateBy, -needed / transform.k, 0)
  }, [regionView, drawerWidth])
  /** What the drawer must not cover: a node and the room its neighbours take, or an edge's two ends. */
  const clearTarget = useMemo((): { ids: readonly string[], reach: number } | null => {
    if (selectedNodeId)
      return { ids: [selectedNodeId], reach: 64 + NODE_W }
    if (selectedEdge)
      return { ids: [selectedEdge.fromNodeId, selectedEdge.toNodeId], reach: 0 }
    return null
  }, [selectedNodeId, selectedEdge])

  // ---------- actions ----------
  const openRegion = useCallback((id: NodeId) => {
    setRegion(id)
    setExpanded(citedAncestors(id))
    // Lands on what was cited, which a tall region could otherwise leave below the fold.
    const cited = [...spotlight].filter(node => index.regionOf.get(node) === id)
    pendingFocus.current = cited.length > 0 ? cited : null
    setHover(null)
    onSelectNode(null)
    onSelectEdge(null)
  }, [onSelectNode, onSelectEdge, citedAncestors, spotlight, index])

  const openOverview = useCallback(() => {
    setRegion(null)
    setExpanded(new Set())
    onSelectNode(null)
    onSelectEdge(null)
  }, [onSelectNode, onSelectEdge])

  const selectNode = useCallback((id: NodeId) => {
    if (id === selectedNodeId) {
      onSelectNode(null)
      return
    }
    onSelectNode(id)
  }, [selectedNodeId, onSelectNode])

  const selectEdge = useCallback((id: EdgeId) => {
    onSelectEdge(id === selectedEdgeId ? null : id)
  }, [selectedEdgeId, onSelectEdge])

  // Runs once the drawer has rendered, so it is measured, and for every way a node or an edge gets selected,
  // including a neighbour picked inside the drawer itself.
  useLayoutEffect(() => {
    if (clearTarget)
      keepClear(clearTarget.ids, clearTarget.reach)
  }, [clearTarget, keepClear])

  // A narrower window or a wider drawer moves the drawer's edge without changing the selection,
  // so the same pan is asked again whenever either one changes size.
  useEffect(() => {
    const svg = svgRef.current
    if (!clearTarget || !svg)
      return
    const observer = new ResizeObserver(() => keepClear(clearTarget.ids, clearTarget.reach))
    observer.observe(svg)
    if (drawerRef.current)
      observer.observe(drawerRef.current)
    return () => observer.disconnect()
  }, [clearTarget, keepClear])

  const toggleType = useCallback((type: NodeTypeId) => {
    setHiddenTypes((current) => {
      const next = new Set(current)
      if (next.has(type))
        next.delete(type)
      else
        next.add(type)
      return next
    })
  }, [])

  const [legendOpen, setLegendOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An open popover closes on its own Esc first, so the map keeps its drawers until the next press.
      if (event.key !== 'Escape' || event.defaultPrevented || legendOpen || exportOpen || isTyping(event.target))
        return
      if (selectedNodeId)
        onSelectNode(null)
      else if (selectedEdgeId)
        onSelectEdge(null)
      else if (driftOpen)
        setDriftOpen(false)
      else if (region)
        openOverview()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedNodeId, selectedEdgeId, driftOpen, legendOpen, exportOpen, region, onSelectNode, onSelectEdge, openOverview])

  const [exporting, setExporting] = useState(false)
  const exportImage = useCallback(async (format: ImageFormat) => {
    const svg = svgRef.current
    const viewport = viewportRef.current
    if (!svg || !viewport)
      return
    setExportOpen(false)
    setExporting(true)
    try {
      await exportMapImage({ svg, viewport, format, fileName: `${workspaceId}-${imageStamp()}.${format}` })
    }
    finally {
      setExporting(false)
    }
  }, [workspaceId])

  const selectedNode = selectedNodeId ? byId.get(selectedNodeId) ?? null : null
  const neighbours = useNodeNeighbors(nodes, edges, selectedNodeId)
  // Counts what the drawer will list. That is the whole graph on the overview, and the open region inside one.
  const totalDrift = useMemo(() => {
    const pool = region ? (index.members.get(region) ?? []).map(id => byId.get(id)).filter((node): node is GraphNode => node !== undefined) : nodes
    return pool.reduce((sum, node) => sum + unacknowledgedDrifts(node).length, 0)
  }, [nodes, region, index, byId])
  const hasDrift = totalDrift > 0

  // Whether the legend fits on the toolbar's one line, decided by the toolbar's own width,
  // since the rail and the drawer change the room it has at any window size.
  const toolbarRef = useRef<HTMLDivElement>(null)
  const legendMeasureRef = useRef<HTMLDivElement>(null)
  const [legendInline, setLegendInline] = useState(false)
  useLayoutEffect(() => {
    const bar = toolbarRef.current
    const measure = legendMeasureRef.current
    if (!bar || !measure)
      return
    const check = (): void => {
      const style = getComputedStyle(bar)
      const room = bar.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
      const gap = Number.parseFloat(style.columnGap) || 0
      const fixed = [...bar.querySelectorAll<HTMLElement>('[data-toolbar-fixed]')]
      const used = fixed.reduce((sum, element) => sum + element.getBoundingClientRect().width + gap, 0)
      setLegendInline(used + measure.getBoundingClientRect().width + gap <= room)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(bar)
    observer.observe(measure)
    return () => observer.disconnect()
  }, [source.isLoading, ontology, index.regions.length])

  if (isEmpty) {
    // Named by the ontology's unit-bearing role, so the copy reads right for any ontology, not just DDD.
    const unitRole = localize(ontology?.sourceRoles.find(role => role.unitBearing)?.label ?? '', locale)
    return (
      <EmptyState
        icon={GitBranch}
        title={t('graph.empty.title')}
        description={t('graph.empty.mapDescription', { unitRole })}
        action={onStartBootstrap
          ? (
              <Button size="sm" onClick={onStartBootstrap}>
                <Sparkles className="size-3.5" />
                {t('graph.empty.bootstrapButton')}
              </Button>
            )
          : undefined}
      />
    )
  }
  if (hasNoRegions)
    return <>{fallback}</>

  const legendTypes = palette.sortNodeTypes((ontology?.nodeTypes ?? []).map(type => type.id).filter(type => type !== hierarchy.containerType))
  const linkedRegions = region ? new Set(regionLinks(index, edges).flatMap(link => link.a === region ? [link.b] : link.b === region ? [link.a] : [])).size : 0

  const legendButtons = legendTypes.map((type) => {
    const off = hiddenTypes.has(type)
    const label = palette.nodeLabel(type)
    // The overview draws regions, not nodes, so a type filter would change nothing there.
    // It shows the legend as a plain key, and the filter comes back inside a region.
    if (!region) {
      return (
        <span key={type} className="flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap py-0.5 pl-1.5 pr-2 text-xs font-medium">
          <i aria-hidden className="h-[5px] w-4 shrink-0 rounded-full" style={{ background: palette.nodeColor(type) }} />
          {label}
        </span>
      )
    }
    // The pressed state says whether the type shows, and the tooltip names what a press will do.
    return (
      <Tooltip key={type}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-pressed={!off}
            onClick={() => toggleType(type)}
            className={cn('flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pl-1.5 pr-2 text-left text-xs font-medium hover:bg-accent', off && 'text-muted-foreground line-through')}
          >
            <i className="h-[5px] w-4 shrink-0 rounded-full" style={{ background: palette.nodeColor(type) }} />
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent>{t(off ? 'graph.map.showType' : 'graph.map.hideType', { type: label })}</TooltipContent>
      </Tooltip>
    )
  })

  return (
    <div className="graph-map flex min-h-0 flex-1 flex-col overflow-clip">
      <div ref={toolbarRef} className="relative flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-card px-4 py-1.5">
        {/* An unseen single-line copy of the legend, measured to decide whether the real one fits inline.
            The clipped box around it keeps its width out of the layout, since an overflowing copy
            would widen what the map scrolls, and focusing a node would then push the whole map aside. */}
        <div aria-hidden inert className="pointer-events-none invisible absolute inset-0 overflow-clip [contain:strict]">
          <div ref={legendMeasureRef} className="flex w-max gap-1">
            {legendButtons}
          </div>
        </div>
        <nav data-toolbar-fixed aria-label={t('graph.toolbar.graphView')} className="flex min-w-0 max-w-full items-center gap-1.5 text-sm font-semibold">
          {region
            ? (
                <>
                  <button type="button" onClick={openOverview} className="min-h-9 shrink-0 text-muted-foreground hover:text-foreground hover:underline">{t('graph.map.overview')}</button>
                  <span className="text-muted-foreground">/</span>
                  <span className="min-w-0 truncate">{cardTitle(byId.get(region)?.name ?? region)}</span>
                </>
              )
            : <span>{t('graph.map.overview')}</span>}
        </nav>
        <span data-toolbar-fixed className="shrink-0 text-xs text-muted-foreground">
          {region
            ? t('graph.map.regionCount', { nodes: (index.members.get(region)?.length ?? 0).toLocaleString(), linked: linkedRegions })
            : t('graph.map.overviewCount', { regions: index.regions.length, nodes: nodes.length.toLocaleString() })}
        </span>
        {arrivalSummary && (
          <span data-toolbar-fixed className="shrink-0 rounded-xs bg-signal-muted px-1.5 py-0.5 text-xs font-semibold text-foreground ring-1 ring-signal-border">
            {t(arrivalSummary.drifted > 0 ? 'graph.map.citedSummaryWithDrift' : 'graph.map.citedSummary', arrivalSummary)}
          </span>
        )}
        {/* The legend doubles as the type filter. When the toolbar cannot hold it on one line,
            it folds into a popover rather than wrapping into a tall block over the map. */}
        {legendInline && (
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
            {legendButtons}
          </div>
        )}
        {/* The trigger and Drift wrap as one pair, so a narrow toolbar never strands Drift on a line alone. */}
        <div className={cn('flex items-center gap-2', !legendInline && 'ml-auto')}>
          {!legendInline && (
            <Popover open={legendOpen} onOpenChange={setLegendOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="flex h-9 shrink-0 items-center gap-1.5 rounded-sm border border-border px-2.5 text-xs font-medium hover:bg-accent">
                  <Shapes className="size-3.5" />
                  {region && hiddenTypes.size > 0 ? t('graph.map.legendHidden', { count: hiddenTypes.size }) : t('graph.map.legend')}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="flex w-56 flex-col gap-0.5 p-1.5">
                {legendButtons}
              </PopoverContent>
            </Popover>
          )}
          <button
            data-toolbar-fixed
            type="button"
            aria-pressed={driftOpen}
            onClick={() => setDriftOpen(open => !open)}
            className={cn(
              'flex h-9 shrink-0 items-center gap-1.5 rounded-sm border-[1.5px] px-2.5 text-xs font-medium',
              // Signal yellow means recorded doubt, so with none recorded the toggle stays plain ink.
              driftOpen && hasDrift ? 'border-signal bg-signal text-signal-foreground' : 'border-rule hover:bg-accent',
              driftOpen && !hasDrift && 'bg-accent',
            )}
          >
            {hasDrift && <span aria-hidden className={cn('size-2 rounded-full ring-1', driftOpen ? 'bg-signal-foreground ring-signal-foreground' : 'bg-signal ring-signal-border')} />}
            {t('graph.map.drift')}
            <span
              className={cn(
                'inline-flex h-[18px] items-center rounded-xs px-1.5 text-2xs font-semibold',
                !hasDrift ? 'bg-muted text-muted-foreground' : driftOpen ? 'bg-signal-foreground text-signal' : 'bg-signal text-signal-foreground',
              )}
            >
              {totalDrift}
            </span>
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-background">
        <svg
          ref={svgRef}
          className="block size-full cursor-grab active:cursor-grabbing"
          onClick={(event) => {
            if (event.target !== event.currentTarget)
              return
            if (selectedNodeId)
              onSelectNode(null)
            else if (selectedEdgeId)
              onSelectEdge(null)
          }}
        >
          <defs>
            <marker id="graph-map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto">
              <path d="M0 0L10 5L0 10z" className="fill-muted-foreground" />
            </marker>
          </defs>
          <g ref={viewportRef} data-map-viewport>
            {overview && (
              <OverviewLayer
                overview={overview}
                hover={hover}
                setHover={setHover}
                onOpen={openRegion}
                palette={palette}
                spotlight={spotlight}
                index={index}
                driftOnly={driftOpen}
              />
            )}
            {regionView && (
              <RegionLayer
                view={regionView}
                byId={byId}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdge ? selectedEdgeId : null}
                spotlight={spotlight}
                palette={palette}
                driftCount={driftCount}
                elsewhere={elsewhere}
                regionName={(id: NodeId) => cardTitle(byId.get(id)?.name ?? id)}
                onSelect={selectNode}
                onSelectEdge={selectEdge}
                onExpand={(parent: NodeId) => setExpanded(current => new Set([...current, parent]))}
                onOpenRegion={openRegion}
              />
            )}
          </g>
        </svg>

        <div className="absolute bottom-3.5 left-3.5 flex flex-col overflow-hidden rounded-md border border-border bg-card shadow-sm">
          {/* Search heads the group, as the way to a node by name rather than by looking. */}
          {onOpenSearch && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t('graph.toolbar.searchNodes')}
                  aria-keyshortcuts="Meta+K"
                  onClick={onOpenSearch}
                  className="grid size-9 place-items-center border-b border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Search className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{t('graph.toolbar.searchNodesTooltip')}</TooltipContent>
            </Tooltip>
          )}
          {[
            { label: t('graph.map.zoomIn'), icon: Plus, run: () => svgRef.current && zoomRef.current && select(svgRef.current).call(zoomRef.current.scaleBy, 1.25) },
            { label: t('graph.map.zoomOut'), icon: Minus, run: () => svgRef.current && zoomRef.current && select(svgRef.current).call(zoomRef.current.scaleBy, 0.8) },
            { label: t('graph.map.fit'), icon: Maximize, run: fit },
          ].map(control => (
            <button key={control.label} type="button" title={control.label} aria-label={control.label} onClick={() => control.run()} className="grid size-9 place-items-center border-b border-border text-muted-foreground hover:bg-accent hover:text-foreground">
              <control.icon className="size-3.5" />
            </button>
          ))}
          {/* Export sits with zoom and fit, since each acts on the drawing once and returns.
              It takes what is drawn now, the overview or the open region, as one file. */}
          <Popover open={exportOpen} onOpenChange={setExportOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('graph.export.buttonTooltip')}
                    disabled={exporting}
                    className="grid size-9 place-items-center text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                  >
                    <Download className="size-3.5" />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent side="right">{t('graph.export.buttonTooltip')}</TooltipContent>
            </Tooltip>
            <PopoverContent side="right" align="end" className="flex w-44 flex-col gap-0.5 p-1.5">
              <p className="px-2 pb-1 pt-0.5 text-2xs font-medium text-muted-foreground">
                {region ? t('graph.export.region', { region: cardTitle(byId.get(region)?.name ?? region) }) : t('graph.export.overview')}
              </p>
              {(['png', 'svg'] as const).map(format => (
                <button
                  key={format}
                  type="button"
                  onClick={() => void exportImage(format)}
                  className="flex min-h-8 items-center gap-2 rounded-sm px-2 text-left text-xs font-medium hover:bg-accent"
                >
                  {t(`graph.export.${format}`)}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>

        {drawerOpen && (
          <aside ref={drawerRef} className={cn(OVERLAY_ASIDE_CLASS, 'flex flex-col border-l-[3px] border-rule bg-card shadow-[-6px_0_20px_rgb(20_24_31/0.08)]')}>
            {selectedNode
              ? (
                  <NodeDetailPanel
                    node={selectedNode}
                    nodesById={neighbours.nodesById}
                    incoming={neighbours.incoming}
                    outgoing={neighbours.outgoing}
                    onClose={() => onSelectNode(null)}
                    onSelectNode={id => onSelectNode(id)}
                  />
                )
              : selectedEdge
                ? (
                    <EdgeDetailPanel
                      edge={selectedEdge}
                      fromNode={byId.get(selectedEdge.fromNodeId)}
                      toNode={byId.get(selectedEdge.toNodeId)}
                      onClose={() => onSelectEdge(null)}
                      onSelectNode={id => onSelectNode(id)}
                    />
                  )
                : (
                    <DriftList
                      index={index}
                      region={region}
                      byId={byId}
                      regionName={(id: NodeId) => cardTitle(byId.get(id)?.name ?? id)}
                      onOpenRegion={openRegion}
                      onSelect={id => onSelectNode(id)}
                      onClose={() => setDriftOpen(false)}
                    />
                  )}
          </aside>
        )}
      </div>
    </div>
  )
}

function OverviewLayer({ overview, hover, setHover, onOpen, palette, spotlight, index, driftOnly }: {
  overview: OverviewShape
  hover: NodeId | null
  setHover: (id: NodeId | null) => void
  onOpen: (id: NodeId) => void
  palette: OntologyPalette
  spotlight: ReadonlySet<NodeId>
  index: RegionIndex
  driftOnly: boolean
}) {
  const { t } = useTranslation()
  const cited = new Set<string>()
  if (spotlight.size > 0) {
    for (const id of spotlight) {
      const home = index.regionOf.get(id)
      if (home)
        cited.add(home)
    }
  }
  const near = hover ? overview.neighbours.get(hover) : undefined
  return (
    <>
      <g>
        {overview.links.map((link) => {
          const a = overview.positions.get(link.a)!
          const b = overview.positions.get(link.b)!
          const touches = hover !== null && (link.a === hover || link.b === hover)
          if (!overview.backbone.has(link) && !touches)
            return null
          const both = cited.has(link.a) && cited.has(link.b)
          return (
            <path
              key={`${link.a}-${link.b}`}
              className={cn('map-link', touches && 'hot', both && 'cited', ((hover && !touches) || (!hover && cited.size > 0 && !both)) && 'dim')}
              strokeWidth={both ? 6 : 1 + Math.sqrt(link.weight) * 2.2}
              d={`M${a.x},${a.y}L${b.x},${b.y}`}
            />
          )
        })}
      </g>
      <g>
        {overview.cards.map((card) => {
          const at = overview.positions.get(card.id)!
          const spec = TIERS[card.tier]
          const total = card.composition.reduce((sum, part) => sum + part.count, 0)
          const barWidth = card.w - spec.pad * 2
          let cursor = spec.pad
          // An arrival quiets every region it did not touch, so the cited ones lead without shouting.
          const dim = (hover !== null && card.id !== hover && !near?.has(card.id))
            || (hover === null && driftOnly && card.drift === 0)
            || (hover === null && cited.size > 0 && !cited.has(card.id))
          return (
            <g
              key={card.id}
              role="button"
              tabIndex={0}
              aria-label={card.name}
              className={cn('map-card', cited.has(card.id) && 'cited', dim && 'dim')}
              transform={`translate(${at.x - card.w / 2},${at.y - card.h / 2})`}
              onMouseEnter={() => setHover(card.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onOpen(card.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onOpen(card.id)
                }
              }}
            >
              <title>{`${card.name}\n${t('graph.map.regionTooltip', { nodes: card.size })}: ${card.composition.map(part => `${part.count} ${palette.nodeLabel(part.type)}`).join(', ')}`}</title>
              {cited.has(card.id) && <rect className="halo" x={-5} y={-5} width={card.w + 10} height={card.h + 10} rx={7} />}
              <rect className="b" width={card.w} height={card.h} rx={4} strokeWidth={spec.stroke} />
              <rect className="focus-ring" data-export-skip x={-4} y={-4} width={card.w + 8} height={card.h + 8} rx={7} />
              {card.lines.map((line, i) => (
                <text key={i} x={spec.pad} y={spec.pad * 0.7 + spec.fs + i * spec.lh} style={{ fontSize: spec.fs, fontWeight: 600 }}>{line}</text>
              ))}
              {card.composition.map((part) => {
                const w = barWidth * part.count / total
                const x = cursor
                cursor += w
                return <rect key={part.type} x={x} y={card.h - spec.pad * 0.7 - spec.bar} width={Math.max(0, w - 1.5)} height={spec.bar} rx={spec.bar / 2} fill={palette.nodeColor(part.type)} />
              })}
              {card.drift > 0 && <DriftBadge right={card.w - spec.pad} centerY={spec.pad * 0.7 + spec.fs * 0.62} count={card.drift} size={badgeSize(spec.fs)} />}
            </g>
          )
        })}
      </g>
    </>
  )
}

function RegionLayer({ view, byId, selectedNodeId, selectedEdgeId, spotlight, palette, driftCount, elsewhere, regionName, onSelect, onSelectEdge, onExpand, onOpenRegion }: {
  view: { folded: ReturnType<typeof foldRegion>, stackOf: Map<NodeId, Stack>, edges: RegionEdge[], laid: ReturnType<typeof layoutRegion> }
  byId: ReadonlyMap<NodeId, GraphNode>
  selectedNodeId: NodeId | null
  selectedEdgeId: EdgeId | null
  spotlight: ReadonlySet<NodeId>
  palette: OntologyPalette
  driftCount: (id: NodeId) => number
  elsewhere: ReadonlyArray<{ id: NodeId, count: number }>
  regionName: (id: NodeId) => string
  onSelect: (id: NodeId) => void
  onSelectEdge: (id: EdgeId) => void
  onExpand: (parent: NodeId) => void
  onOpenRegion: (id: NodeId) => void
}) {
  const { t } = useTranslation()
  const { laid } = view
  const near = new Set<string>()
  const pickedEdge = selectedEdgeId ? view.edges.find(edge => edge.id === selectedEdgeId) : undefined
  if (selectedNodeId) {
    near.add(selectedNodeId)
    for (const edge of view.edges) {
      if (edge.from === selectedNodeId)
        near.add(edge.to)
      if (edge.to === selectedNodeId)
        near.add(edge.from)
    }
  }
  else if (pickedEdge) {
    near.add(pickedEdge.from)
    near.add(pickedEdge.to)
  }
  // Either kind of selection quiets what it does not touch, the same way.
  const focused = selectedNodeId !== null || pickedEdge !== undefined
  const selectedAt = selectedNodeId ? laid.positions.get(selectedNodeId) : undefined
  // The strongest few only, every other region is one line in the drawer away.
  const shown = elsewhere.slice(0, MAX_ELSEWHERE)
  const more = elsewhere.length - shown.length
  const ghostX = laid.width + 70
  const ghostTop = selectedAt ? Math.max(10, selectedAt.y - (shown.length * (NODE_H + 10)) / 2) : 0

  return (
    <>
      <g>
        {view.edges.map((edge) => {
          const points = laid.routes.get(edge.id)
          if (!points)
            return null
          const picked = edge === pickedEdge
          const hot = picked || (selectedNodeId !== null && (edge.from === selectedNodeId || edge.to === selectedNodeId))
          const d = curve(points)
          const line = <path className={cn('map-edge', hot && 'hot', focused && !hot && 'dim', edge.edge && 'group-hover:[stroke-opacity:0.9] group-hover:[stroke:var(--rule)] group-focus-visible:[stroke:var(--ring)] group-focus-visible:[stroke-width:2.5px]', picked && '[stroke-opacity:1] [stroke-width:2.5px]')} d={d} markerEnd="url(#graph-map-arrow)" />
          // A folded edge stands for several, so only an edge drawn whole opens on its own.
          if (!edge.edge)
            return <g key={edge.id}>{line}</g>
          const graphEdge = edge.edge
          const fromName = byId.get(graphEdge.fromNodeId)?.name ?? graphEdge.fromNodeId
          const toName = byId.get(graphEdge.toNodeId)?.name ?? graphEdge.toNodeId
          return (
            <g
              key={edge.id}
              role="button"
              tabIndex={0}
              aria-pressed={picked}
              aria-label={`${edge.label}: ${fromName} → ${toName}`}
              className="group"
              onClick={(event) => {
                event.stopPropagation()
                onSelectEdge(graphEdge.id)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelectEdge(graphEdge.id)
                }
              }}
            >
              <title>{`${edge.label}: ${fromName} → ${toName}`}</title>
              {/* The selection is the ink line itself, heavier, with the "you are here" halo a selected node wears round its plate:
                  a signal ring held off the line by a gap of canvas, so the line still reads as ink and not as a yellow stroke. */}
              {picked && (
                <>
                  <path d={d} className="fill-none [stroke-linecap:round] [stroke-width:10px] [stroke:var(--signal)]" />
                  <path d={d} className="fill-none [stroke-linecap:round] [stroke-width:5px] [stroke:var(--background)]" />
                </>
              )}
              {line}
              {/* A wide invisible stroke to aim at, since a 1.25px line is too thin to hit with a pointer, let alone a finger. */}
              <path data-export-skip d={d} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" />
            </g>
          )
        })}
        {selectedAt && shown.map((ghost, i) => {
          const y = ghostTop + i * (NODE_H + 10) + NODE_H / 2
          const sx = selectedAt.x + NODE_W / 2
          const mx = (sx + ghostX) / 2
          return <path key={ghost.id} className="map-edge ghost" d={curve([{ x: sx, y: selectedAt.y }, { x: mx, y: selectedAt.y }, { x: mx, y }, { x: ghostX, y }])} markerEnd="url(#graph-map-arrow)" />
        })}
      </g>
      <g>
        {view.folded.visible.map((id) => {
          const node = byId.get(id)
          const at = laid.positions.get(id)
          if (!node || !at)
            return null
          return (
            <MapNode
              key={id}
              x={at.x - NODE_W / 2}
              y={at.y - NODE_H / 2}
              colors={[palette.nodeColor(node.type)]}
              kind="node"
              typeLabel={palette.nodeLabel(node.type)}
              title={cardTitle(node.name)}
              fullTitle={node.name}
              drift={driftCount(id)}
              selected={id === selectedNodeId}
              cited={spotlight.has(id)}
              dim={focused ? !near.has(id) : spotlight.size > 0 && !spotlight.has(id)}
              onActivate={() => onSelect(id)}
            />
          )
        })}
        {view.folded.stacks.map((stack) => {
          const at = laid.positions.get(stack.id)
          if (!at)
            return null
          const counts = new Map<NodeTypeId, number>()
          for (const child of stack.children) {
            const type = byId.get(child)?.type
            if (type)
              counts.set(type, (counts.get(type) ?? 0) + 1)
          }
          const types = palette.sortNodeTypes([...counts.keys()])
          const summary = types.map(type => `${counts.get(type)} ${palette.nodeLabel(type)}`).join(' · ')
          return (
            <MapNode
              key={stack.id}
              x={at.x - NODE_W / 2}
              y={at.y - NODE_H / 2}
              colors={types.map(type => palette.nodeColor(type))}
              kind="stack"
              typeLabel={t('graph.map.expand')}
              title={summary}
              fullTitle={summary}
              drift={stack.hidden.reduce((sum, id) => sum + driftCount(id), 0)}
              selected={false}
              cited={stack.hidden.some(id => spotlight.has(id))}
              dim={focused ? !near.has(stack.id) : spotlight.size > 0 && !stack.hidden.some(id => spotlight.has(id))}
              onActivate={() => onExpand(stack.parent)}
            />
          )
        })}
        {selectedAt && more > 0 && (
          <text className="map-more" x={ghostX + 10} y={ghostTop + shown.length * (NODE_H + 10) + 8}>{t('graph.map.moreElsewhere', { count: more })}</text>
        )}
        {selectedAt && shown.map((ghost, i) => (
          <MapNode
            key={ghost.id}
            x={ghostX}
            y={ghostTop + i * (NODE_H + 10)}
            colors={['var(--muted-foreground)']}
            kind="ghost"
            typeLabel={t('graph.map.elsewhere', { count: ghost.count })}
            title={regionName(ghost.id)}
            fullTitle={regionName(ghost.id)}
            drift={0}
            selected={false}
            cited={false}
            dim={false}
            onActivate={() => onOpenRegion(ghost.id)}
          />
        ))}
      </g>
      {/* Labels sit above the nodes, so a label near its target is never drawn under the card. */}
      <g>
        {focused && placeEdgeLabels(view.edges.filter(edge => edge === pickedEdge || edge.from === selectedNodeId || edge.to === selectedNodeId), laid).map(label => (
          <text key={label.id} className="map-edge-label" x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central">{label.text}</text>
        ))}
      </g>
    </>
  )
}

const EDGE_LABEL_FONT = `600 11px ${SANS}`
const EDGE_LABEL_H = 14
/** Where along its route a label may sit, nearest the middle first. */
const LABEL_FRACTIONS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]

/**
 * Each edge's label at a point on its own route, clear of every node plate and every label already placed.
 * Edges that fan out of one node share their first stretch, so their midpoints crowd together;
 * a label tries points further along its route, and is left off when none is clear,
 * since the drawer lists every relation by name anyway.
 */
function placeEdgeLabels(edges: readonly RegionEdge[], laid: ReturnType<typeof layoutRegion>): Array<{ id: string, text: string, x: number, y: number }> {
  interface Box { l: number, r: number, t: number, b: number }
  const overlaps = (a: Box, b: Box): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  const taken: Box[] = [...laid.positions.values()].map(at => ({ l: at.x - NODE_W / 2, r: at.x + NODE_W / 2, t: at.y - NODE_H / 2, b: at.y + NODE_H / 2 }))
  const placed: Array<{ id: string, text: string, x: number, y: number }> = []
  for (const edge of edges) {
    const points = laid.routes.get(edge.id)
    if (!points || !edge.label)
      continue
    const half = measureText(edge.label, EDGE_LABEL_FONT) / 2 + 3
    for (const fraction of LABEL_FRACTIONS) {
      const at = alongRoute(points, fraction)
      const box = { l: at.x - half, r: at.x + half, t: at.y - EDGE_LABEL_H / 2, b: at.y + EDGE_LABEL_H / 2 }
      if (taken.some(other => overlaps(box, other)))
        continue
      taken.push(box)
      placed.push({ id: edge.id, text: edge.label, x: at.x, y: at.y })
      break
    }
  }
  return placed
}

function DriftList({ index, region, byId, regionName, onOpenRegion, onSelect, onClose }: {
  index: RegionIndex
  region: NodeId | null
  byId: ReadonlyMap<NodeId, GraphNode>
  regionName: (id: NodeId) => string
  onOpenRegion: (id: NodeId) => void
  onSelect: (id: NodeId) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const driftsOf = (id: NodeId) => {
    const node = byId.get(id)
    return node ? unacknowledgedDrifts(node) : []
  }
  const groups = region
    ? []
    : index.regions.map(id => ({ id, count: (index.members.get(id) ?? []).reduce((sum, member) => sum + driftsOf(member).length, 0) })).filter(group => group.count > 0).sort((a, b) => b.count - a.count)
  // Nodes no single region holds, such as a role many share, are listed one by one under the regions.
  const pool = region ? index.members.get(region) ?? [] : [...byId.keys()].filter(id => !index.regionOf.has(id))
  const items = pool.flatMap(id => driftsOf(id).map(drift => ({ id, drift })))
  const total = items.length + groups.reduce((sum, group) => sum + group.count, 0)
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex min-h-12 items-center gap-2 border-b-2 border-rule py-2 pl-4 pr-2">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal ring-1 ring-signal-border" />
        <h3 className="flex-1 text-xs font-semibold">{t('graph.map.driftTitle', { count: total })}</h3>
        <button type="button" aria-label={t('common.close')} onClick={onClose} className="grid size-7 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground pointer-coarse:size-9">
          <X className="size-4" />
        </button>
      </header>
      <div className="flex-1 overflow-auto">
        <p className="border-b border-border px-4 py-2.5 text-xs leading-relaxed text-muted-foreground">{t('graph.map.driftIntro')}</p>
        {region && items.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{t('graph.map.driftNone')}</p>}
        {groups.map(group => (
          <button key={group.id} type="button" onClick={() => onOpenRegion(group.id)} className="flex w-full items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-left text-sm font-semibold hover:bg-accent">
            <span className="min-w-0 flex-1">{regionName(group.id)}</span>
            <span className="inline-flex shrink-0 items-center gap-1 text-2xs font-semibold">
              <span aria-hidden className="size-2 rounded-full bg-signal ring-1 ring-signal-border" />
              {group.count}
            </span>
          </button>
        ))}
        {items.map(({ id, drift }) => (
          <button key={`${id}-${drift.id}`} type="button" onClick={() => onSelect(id)} className="block w-full border-b border-border px-4 py-2.5 text-left text-xs leading-relaxed [overflow-wrap:anywhere] hover:bg-signal-muted">
            <strong className="block text-sm font-semibold">{cardTitle(byId.get(id)?.name ?? id)}</strong>
            {drift.description}
            {/* One reference per line, laid out as the node panel lists them.
                Spans rather than a list, because a list cannot sit inside a button. */}
            {drift.sourceReferences.map((reference, index) => (
              <span key={`${reference.sourceId}-${index}`} className="mt-1 block font-mono text-2xs">
                <span className="block text-foreground">{reference.sourceId}</span>
                <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                  {formatLocation(reference.location.uri, reference.location.startLine, reference.location.endLine)}
                </span>
              </span>
            ))}
          </button>
        ))}
      </div>
    </div>
  )
}

interface Bounds {
  x: number
  y: number
  w: number
  h: number
}

function boundsOf(boxes: ReadonlyArray<{ x: number, y: number, w: number, h: number }>, pad: number): Bounds {
  if (boxes.length === 0)
    return { x: 0, y: 0, w: 1, h: 1 }
  const x = Math.min(...boxes.map(box => box.x - box.w / 2)) - pad
  const y = Math.min(...boxes.map(box => box.y - box.h / 2)) - pad
  const right = Math.max(...boxes.map(box => box.x + box.w / 2)) + pad
  const bottom = Math.max(...boxes.map(box => box.y + box.h / 2)) + pad
  return { x, y, w: right - x, h: bottom - y }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}
