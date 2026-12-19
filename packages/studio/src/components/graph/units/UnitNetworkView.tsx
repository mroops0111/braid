import type { EdgeId, GraphEdge, GraphNode, NodeId, UnitNetwork, UnitRelation, UnitRelationKind } from '@braidhq/schema'
import type { WeightedLink } from '../map/layout'
import type { OntologyPalette } from '../ontologyPalette'
import type { UnitFocus, UnitOverview } from './unitMap'
import { select } from 'd3-selection'
import { zoomIdentity } from 'd3-zoom'
import { ArrowDownToDot, ArrowUpFromDot, Combine, Info, MapPinned } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DetailPanel, DetailRow, ROW_MARK_CLASS, SectionTitle } from '@/components/DetailPanel'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isTypingTarget } from '@/lib/keyboard'
import { useModelSnapshot, useUnitNetwork, useWorkspaces } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { backboneLinks, cardTitle, fitTransform, layoutRegion, neighbourMap, placeEdgeLabels, wrapText } from '../map/layout'
import { LegendPopover, MAP_TOOLBAR_CLASS, MapArrowMarker, MapBreadcrumb, TypeMark, ZoomControls } from '../map/MapChrome'
import { curve, MapNode, NODE_H, NODE_W } from '../map/MapNode'
import { measureText, SANS, useFontsReady } from '../map/measure'
import { measureCard, OverviewCard, OverviewLinks } from '../map/OverviewCard'
import { useMapZoom } from '../map/useMapZoom'
import { detailAsideWidth, OVERLAY_ASIDE_CLASS } from '../styleTokens'
import { PaletteProvider, usePalette, usePaletteContext } from '../usePalette'
import { displayNames, relationsByOther, unitFocus, unitLinks, unitOverview } from './unitMap'

const KINDS: readonly UnitRelationKind[] = ['sharedGroup', 'sharedNode', 'crossEdge', 'explicitLink']
const ZOOM_EXTENT: readonly [number, number] = [0.15, 2.5]
/**
 * The smallest a fit draws, a scale where a card's name still reads. Past it the picture spills and the reader pans.
 */
const MIN_FIT_ZOOM = 0.6
/** The zoom controls' column at the pane's left edge, which a fit keeps clear of. */
const CONTROLS_CLEARANCE = 64
/** The font a line's label is set in, as `.map-edge-label` sets it. */
const EDGE_LABEL_FONT = `600 11px ${SANS}`
/** How wide the leading reason on a line's label may run before it is cut, the rest of its reasons counted after it. */
const EDGE_LABEL_WIDTH = 190
/**
 * Lines a focus draws one by one before units related the same way fold into a stack,
 * as a map region folds past its budget.
 */
const FOCUS_BUDGET = 12

export interface UnitNetworkViewProps {
  workspaceId: string
  /** The unit in focus, drawn with every unit related to it. Null is the overview. */
  selectedUnit: string | null
  onSelectUnit: (key: string | null) => void
  /** Shows these nodes on the map, as a unit's own slice of the graph. */
  onOpenNodes: (ids: readonly NodeId[], origin: string) => void
}

/**
 * Every unit of the workspace, read the way the map reads the graph, with the map's own cards, lines and chrome.
 *
 * The overview draws each unit as a card, sized by how many others it relates to,
 * with the node types it cites along its foot, and the strongest lines between them.
 * Opening a unit draws it with every unit it relates to, left to right in the direction a change travels,
 * each line named by what it rests on, with the unit's detail over the right edge.
 */
export function UnitNetworkView(props: UnitNetworkViewProps) {
  // Node colours and edge labels come from the workspace's ontology, as on the map and in the table.
  const palette = usePalette(props.workspaceId)
  return (
    <PaletteProvider value={palette}>
      <UnitNetworkBody {...props} palette={palette} />
    </PaletteProvider>
  )
}

function UnitNetworkBody(props: UnitNetworkViewProps & { palette: OntologyPalette }) {
  const { t } = useTranslation()
  const { data: network, isLoading } = useUnitNetwork(props.workspaceId)
  const { data: snapshot } = useModelSnapshot(props.workspaceId)
  if (isLoading || !network)
    return <p className="p-6 text-sm text-muted-foreground">{t('common.loading')}</p>
  if (network.units.length === 0)
    return <p className="p-6 text-sm text-muted-foreground">{t('graph.units.empty')}</p>
  return <UnitMap {...props} network={network} nodes={snapshot?.nodes ?? []} edges={snapshot?.edges ?? []} />
}

function UnitMap({ workspaceId, selectedUnit, onSelectUnit, onOpenNodes, palette, network, nodes, edges }: UnitNetworkViewProps & {
  palette: OntologyPalette
  network: UnitNetwork
  nodes: readonly GraphNode[]
  edges: readonly GraphEdge[]
}) {
  const { t } = useTranslation()
  const fontsReady = useFontsReady()
  const [hidden, setHidden] = useState<ReadonlySet<UnitRelationKind>>(() => new Set())
  const [hover, setHover] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const nodesById = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes])
  const edgesById = useMemo(() => new Map(edges.map(edge => [edge.id, edge])), [edges])
  const names = useMemo(() => displayNames(network.units), [network])
  const focus = selectedUnit && network.units.some(unit => unit.key === selectedUnit) ? selectedUnit : null

  // Each focus starts folded, and the overview it returns to has nothing hovered.
  useEffect(() => {
    setExpanded(new Set())
    setHover(null)
  }, [focus])

  // Escape climbs back to the overview, as the breadcrumb does.
  useEffect(() => {
    if (!focus)
      return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !isTypingTarget(event.target))
        onSelectUnit(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focus, onSelectUnit])

  const overview = useMemo(() => unitOverview(network, {
    typeOf: id => nodesById.get(id)?.type,
    sortTypes: palette.sortNodeTypes,
    measureCard,
  // fontsReady re-measures titles once the real face has loaded.
  }), [network, nodesById, palette, fontsReady])
  const shown = useMemo(() => network.relations.filter(relation => !hidden.has(relation.kind)), [network, hidden])
  const links = useMemo(() => unitLinks(network.relations, hidden), [network, hidden])

  const focusView = useMemo(() => {
    if (!focus)
      return null
    const context = { link: t('graph.units.kind.explicitLink'), palette, nodesById, edgesById }
    const reasonsOf = (relations: readonly UnitRelation[]): string[] => [...new Set(relations.flatMap(relation => relationReasons(relation, context)))]
    // A line names its leading reason and counts the rest, since its own style already says what kind it is.
    // The panel and the line's tooltip give every reason in full.
    const reason = (relations: readonly UnitRelation[]): string => {
      const [first = '', ...rest] = reasonsOf(relations)
      const lead = wrapText(first, EDGE_LABEL_WIDTH, 1, EDGE_LABEL_FONT, measureText)[0] ?? ''
      return rest.length > 0 ? `${lead} +${rest.length}` : lead
    }
    const slice = unitFocus(network.relations, focus, { hidden, reason, budget: FOCUS_BUDGET, expanded })
    const details = new Map(slice.edges.map(edge => [edge.id, reasonsOf(edge.relations).join('\n')]))
    const boxes = [...slice.members, ...slice.stacks.map(stack => stack.id)].map(id => ({ id, w: NODE_W, h: NODE_H }))
    // The gap between columns holds the widest label, so every line keeps its reason beside it.
    const widest = Math.max(0, ...slice.edges.map(edge => measureText(edge.reason, EDGE_LABEL_FONT)))
    const laid = layoutRegion(boxes, slice.edges, Math.min(260, Math.max(64, widest + 40)))
    return { ...slice, laid, details }
  // fontsReady re-measures labels once the real face has loaded.
  }, [network, focus, hidden, expanded, t, palette, nodesById, edgesById, fontsReady])

  const { svgRef, viewportRef, zoomRef, zoomBy } = useMapZoom({ enabled: true, scaleExtent: ZOOM_EXTENT })

  const fit = useCallback(() => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour)
      return
    const { width, height } = svg.getBoundingClientRect()
    if (width === 0 || height === 0)
      return
    // The detail covers the right edge while a unit is open,
    // so the fit leaves that much out unless it covers everything.
    const drawer = focusView ? detailAsideWidth(width) : 0
    const box = focusView ? { x: 0, y: 0, w: focusView.laid.width, h: focusView.laid.height } : overview.bounds
    const pad = 40
    const fitted = fitTransform(box, { width, height }, { left: CONTROLS_CLEARANCE, right: width - drawer > 160 ? drawer : 0, pad }, { min: MIN_FIT_ZOOM, max: focusView ? 1 : 1.2 })
    // A slice taller than the pane is centred on the focused card, so the reader starts where they clicked.
    const centre = focusView?.laid.positions.get(focus ?? '')
    const y = centre && box.h * fitted.k > height - pad * 2 ? height / 2 - centre.y * fitted.k : fitted.y
    select(svg).call(behaviour.transform, zoomIdentity.translate(fitted.x, y).scale(fitted.k))
  }, [focus, focusView, overview, svgRef, zoomRef])

  // Fits when what is drawn changes in kind, such as another unit, the overview, or a kind shown or hidden.
  useLayoutEffect(() => {
    fit()
  }, [fit])

  const toggle = (kind: UnitRelationKind): void => {
    const next = new Set(hidden)
    if (next.has(kind))
      next.delete(kind)
    else
      next.add(kind)
    setHidden(next)
  }
  const legendTypes = palette.sortNodeTypes([...new Set(overview.cards.flatMap(card => card.composition.map(part => part.type)))])

  return (
    <div className="graph-map flex min-h-0 flex-1 flex-col overflow-clip">
      <div className={MAP_TOOLBAR_CLASS}>
        <MapBreadcrumb label={t('graph.units.canvasLabel')} current={focus ? names.get(focus) ?? focus : null} onOverview={() => onSelectUnit(null)} />
        <span className="shrink-0 text-xs text-muted-foreground">
          {focusView
            ? t('graph.units.focusCount', { count: focusView.members.length - 1 + focusView.stacks.reduce((sum, stack) => sum + stack.keys.length, 0) })
            : t('graph.units.overviewCount', { units: network.units.length, relations: shown.length })}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={t('graph.units.about')} className="grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground">
              <Info className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-72">{t('graph.units.about')}</TooltipContent>
        </Tooltip>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {legendTypes.length > 0 && (
            <LegendPopover label={t('graph.map.legend')}>
              {legendTypes.map(type => (
                <span key={type} className="flex min-h-8 items-center gap-1.5 px-1.5 text-xs font-medium">
                  <TypeMark color={palette.nodeColor(type)} className="w-4" />
                  {palette.nodeLabel(type)}
                </span>
              ))}
            </LegendPopover>
          )}
          {KINDS.map((kind) => {
            const count = network.relations.filter(relation => relation.kind === kind).length
            // A kind this network has none of has nothing to hide, so it offers no toggle.
            if (count === 0)
              return null
            const off = hidden.has(kind)
            return (
              <Tooltip key={kind}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={!off}
                    onClick={() => toggle(kind)}
                    className={cn('flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pl-1.5 pr-2 text-left text-xs font-medium hover:bg-accent', off && 'text-muted-foreground line-through')}
                  >
                    <KindSwatch kind={kind} />
                    {t(`graph.units.kind.${kind}`)}
                    <span className="text-2xs text-muted-foreground">{count}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-72">{t(`graph.units.kindHint.${kind}`)}</TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-background">
        <svg ref={svgRef} aria-label={t('graph.units.canvasLabel')} className="block size-full cursor-grab active:cursor-grabbing">
          <defs>
            <MapArrowMarker id="unit-map-arrow" />
          </defs>
          <g ref={viewportRef}>
            {focus && focusView
              ? (
                  <FocusLayer
                    focus={focus}
                    view={focusView}
                    network={network}
                    names={names}
                    nodesById={nodesById}
                    onOpen={onSelectUnit}
                    onExpand={id => setExpanded(current => new Set([...current, id]))}
                  />
                )
              : <OverviewLayer overview={overview} links={links} hover={hover} setHover={setHover} onOpen={onSelectUnit} />}
          </g>
        </svg>

        <ZoomControls zoomBy={zoomBy} fit={fit} className="bottom-3.5 left-3.5" />

        {focus && (
          <aside className={OVERLAY_ASIDE_CLASS}>
            <UnitDetail
              workspaceId={workspaceId}
              network={network}
              unitKey={focus}
              hidden={hidden}
              names={names}
              nodesById={nodesById}
              edgesById={edgesById}
              onSelectUnit={onSelectUnit}
              onOpenNodes={onOpenNodes}
            />
          </aside>
        )}
      </div>
    </div>
  )
}

/** The line a kind is drawn with, in small, as the map's legend shows a type's bar. */
function KindSwatch({ kind }: { kind: UnitRelationKind }) {
  const directed = kind === 'crossEdge' || kind === 'explicitLink'
  return (
    <svg aria-hidden width="18" height="8" className="shrink-0">
      <line
        x1="1"
        y1="4"
        x2={directed ? 13 : 17}
        y2="4"
        stroke="var(--muted-foreground)"
        strokeWidth={kind === 'sharedGroup' ? 3 : 1.75}
        // A shared node is the weaker shared claim, so it is dotted where a shared group is solid.
        strokeDasharray={kind === 'explicitLink' ? '3 2' : kind === 'sharedNode' ? '1.5 2' : undefined}
      />
      {directed && <path d="M12 1 L17 4 L12 7 Z" fill="var(--muted-foreground)" />}
    </svg>
  )
}

/** The overview, drawn with the map's own region cards and lines. */
function OverviewLayer({ overview, links, hover, setHover, onOpen }: {
  overview: UnitOverview
  links: readonly WeightedLink[]
  hover: string | null
  setHover: (key: string | null) => void
  onOpen: (key: string) => void
}) {
  const { t } = useTranslation()
  const near = hover ? neighbourMap(links).get(hover) : undefined
  return (
    <>
      <OverviewLinks links={links} positions={overview.positions} backbone={backboneLinks(links)} hover={hover} />
      <g>
        {overview.cards.map(card => (
          <OverviewCard
            key={card.id}
            card={card}
            at={overview.positions.get(card.id)!}
            tooltip={`${card.name}\n${t('graph.units.cardTooltip', { related: card.related, nodes: card.composition.reduce((sum, part) => sum + part.count, 0) })}`}
            dim={hover !== null && card.id !== hover && !near?.has(card.id)}
            // A unit nothing cites yet takes a dashed rule, since only its own text can relate it to the rest.
            dashed={card.uncited}
            onOpen={() => {
              setHover(null)
              onOpen(card.id)
            }}
            onHover={hovering => setHover(hovering ? card.id : null)}
          />
        ))}
      </g>
    </>
  )
}

/** The focused unit and every unit related to it, each line named by what it rests on. */
function FocusLayer({ focus, view, network, names, nodesById, onOpen, onExpand }: {
  focus: string
  view: UnitFocus & { laid: ReturnType<typeof layoutRegion>, details: ReadonlyMap<string, string> }
  network: UnitNetwork
  names: ReadonlyMap<string, string>
  nodesById: ReadonlyMap<NodeId, GraphNode>
  onOpen: (key: string) => void
  onExpand: (stackId: string) => void
}) {
  const { t } = useTranslation()
  const palette = usePaletteContext()
  const units = new Map(network.units.map(unit => [unit.key, unit]))
  const labels = placeEdgeLabels(
    view.edges.map(edge => ({ id: edge.id, label: edge.reason })),
    view.laid,
    { w: NODE_W, h: NODE_H },
    text => measureText(text, EDGE_LABEL_FONT),
  )
  // Drawn in reading order, columns left to right and top to bottom, so Tab walks the slice as it reads.
  const ordered = [...view.members].sort((a, b) => {
    const pa = view.laid.positions.get(a)
    const pb = view.laid.positions.get(b)
    return (pa?.x ?? 0) - (pb?.x ?? 0) || (pa?.y ?? 0) - (pb?.y ?? 0)
  })
  return (
    <>
      <g>
        {view.edges.map((edge) => {
          const points = view.laid.routes.get(edge.id)
          if (!points)
            return null
          const kinds = new Set(edge.relations.map(relation => relation.kind))
          const only = kinds.size === 1 ? [...kinds][0] : undefined
          const d = curve(points)
          return (
            <g key={edge.id}>
              <title>{view.details.get(edge.id)}</title>
              <path
                // Drawn as the legend draws its kind.
                // A text link alone is dashed and a shared node alone dotted, since each is the weaker claim.
                className={cn('map-edge', only === 'explicitLink' && 'ghost')}
                strokeWidth={kinds.has('sharedGroup') ? 3.5 : undefined}
                strokeDasharray={only === 'sharedNode' ? '1.5 4' : undefined}
                d={d}
                markerEnd={edge.arrow !== 'none' ? 'url(#unit-map-arrow)' : undefined}
                markerStart={edge.arrow === 'both' ? 'url(#unit-map-arrow)' : undefined}
              />
              {/* A wide invisible stroke to aim at, so the tooltip opens without hitting a 2px line. */}
              <path d={d} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" />
            </g>
          )
        })}
      </g>
      <g>
        {ordered.map((key) => {
          const unit = units.get(key)
          const at = view.laid.positions.get(key)
          if (!unit || !at)
            return null
          const home = unit.containerIds[0]
          const types = palette.sortNodeTypes([...new Set(unit.nodeIds.flatMap(id => nodesById.get(id)?.type ?? []))]).slice(0, 3)
          return (
            <MapNode
              key={key}
              x={at.x - NODE_W / 2}
              y={at.y - NODE_H / 2}
              colors={types.map(type => palette.nodeColor(type))}
              kind={unit.nodeIds.length === 0 ? 'ghost' : 'node'}
              // The area it cites most, so a card says where in the model it sits.
              typeLabel={home ? (nodesById.get(home)?.name ?? home) : t('graph.units.legendUncited')}
              title={names.get(key) ?? unit.name}
              fullTitle={unit.name}
              drift={0}
              selected={key === focus}
              cited={false}
              dim={false}
              onActivate={() => onOpen(key)}
            />
          )
        })}
        {view.stacks.map((stack) => {
          const at = view.laid.positions.get(stack.id)
          if (!at)
            return null
          return (
            <MapNode
              key={stack.id}
              x={at.x - NODE_W / 2}
              y={at.y - NODE_H / 2}
              colors={[]}
              kind="stack"
              typeLabel={t('graph.units.stackType')}
              title={t('graph.units.stackTitle', { count: stack.keys.length })}
              fullTitle={stack.keys.map(key => names.get(key) ?? key).join('\n')}
              drift={0}
              selected={false}
              cited={false}
              dim={false}
              onActivate={() => onExpand(stack.id)}
            />
          )
        })}
      </g>
      {/* Labels sit above the cards, so a label near its target is never drawn under one. */}
      <g>
        {labels.map(placed => (
          <text key={placed.id} className="map-edge-label" x={placed.x} y={placed.y} textAnchor="middle" dominantBaseline="central">{placed.text}</text>
        ))}
      </g>
    </>
  )
}

/**
 * What a relation rests on, as reasons a line can name. Shared nodes give their names, and crossing edges their types.
 */
function relationReasons(relation: UnitRelation, context: {
  /** The reader's word for a link in the text. */
  link: string
  palette: OntologyPalette
  nodesById: ReadonlyMap<NodeId, GraphNode>
  edgesById: ReadonlyMap<EdgeId, GraphEdge>
}): string[] {
  if (relation.kind === 'explicitLink')
    return [context.link]
  if (relation.kind === 'crossEdge')
    return relation.edgeIds.flatMap(id => context.edgesById.get(id)?.type ?? []).map(type => context.palette.edgeLabel(type))
  return relation.nodeIds.map(id => cardTitle(context.nodesById.get(id)?.name ?? id))
}

function UnitDetail({ workspaceId, network, unitKey, hidden, names, nodesById, edgesById, onSelectUnit, onOpenNodes }: {
  workspaceId: string
  network: UnitNetwork
  unitKey: string
  hidden: ReadonlySet<UnitRelationKind>
  names: ReadonlyMap<string, string>
  nodesById: ReadonlyMap<NodeId, GraphNode>
  edgesById: ReadonlyMap<EdgeId, GraphEdge>
  onSelectUnit: (key: string | null) => void
  onOpenNodes: (ids: readonly NodeId[], origin: string) => void
}) {
  const { t } = useTranslation()
  const { data: workspaces } = useWorkspaces()
  const palette = usePaletteContext()
  const unit = network.units.find(candidate => candidate.key === unitKey)!
  const source = workspaces?.items.find(workspace => workspace.id === workspaceId)?.productManifest.sources.find(each => each.id === unit.sourceId)
  const home = unit.containerIds[0] ? nodesById.get(unit.containerIds[0]) : undefined

  const mine = network.relations.filter(relation => !hidden.has(relation.kind))
  const sections = [
    { id: 'shared', icon: Combine, keep: (relation: UnitRelation) => !relation.directed },
    { id: 'affectedBy', icon: ArrowDownToDot, keep: (relation: UnitRelation) => relation.directed && relation.to === unitKey },
    { id: 'affects', icon: ArrowUpFromDot, keep: (relation: UnitRelation) => relation.directed && relation.from === unitKey },
  ] as const
  const weight = (list: readonly UnitRelation[]): number => list.reduce((sum, relation) => sum + relation.weight, 0)
  // Grouped by type in the ontology's order, so the panel lists what it cites as the legend reads.
  const cited = palette.sortNodeTypes([...new Set(unit.nodeIds.flatMap(id => nodesById.get(id)?.type ?? []))])
    .flatMap(type => unit.nodeIds.filter(id => nodesById.get(id)?.type === type))

  return (
    <DetailPanel
      title={unit.name}
      subtitle={source ? `${source.name} · ${unit.path}` : unit.path}
      onClose={() => onSelectUnit(null)}
      badges={(
        <>
          {/* Named by the ontology's label for the role, since the role id is a code the reader never chose. */}
          {source && (
            <span className="inline-flex items-center rounded-sm border border-border px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
              {palette.sourceRoleLabel(source.role)}
            </span>
          )}
          {home && (
            <span className={cn(ROW_MARK_CLASS, 'inline-flex items-center gap-1.5')}>
              <TypeMark color={palette.nodeColor(home.type)} />
              {home.name}
            </span>
          )}
        </>
      )}
      actions={(
        unit.nodeIds.length > 0 && (
          <Button size="xs" variant="outline" onClick={() => onOpenNodes(unit.nodeIds, unit.name)}>
            <MapPinned />
            {t('graph.units.showOnMap', { count: unit.nodeIds.length })}
          </Button>
        )
      )}
    >
      {unit.nodeIds.length === 0 && <p className="text-xs text-muted-foreground">{t('graph.units.uncited')}</p>}
      {relationsByOther(mine, unitKey).size === 0 && unit.nodeIds.length > 0 && <p className="text-xs text-muted-foreground">{t('graph.units.unrelated')}</p>}
      {sections.map((section) => {
        // One row per unit, since a unit may share a group and a node with this one at once.
        const rows = [...relationsByOther(mine.filter(section.keep), unitKey)].sort((a, b) => weight(b[1]) - weight(a[1]))
        if (rows.length === 0)
          return null
        return (
          <section key={section.id}>
            <SectionTitle>{t(`graph.units.section.${section.id}`, { count: rows.length })}</SectionTitle>
            <ul className="mt-1.5 space-y-0.5">
              {rows.map(([other, relations]) => (
                <li key={other}>
                  <DetailRow
                    icon={section.icon}
                    label={names.get(other) ?? other}
                    after={[...new Set(relations.map(relation => t(`graph.units.kind.${relation.kind}`)))].join(' · ')}
                    title={network.units.find(each => each.key === other)?.name ?? other}
                    onClick={() => onSelectUnit(other)}
                  />
                  {relations.map(relation => (
                    <Backing key={relation.kind} relation={relation} origin={unit.name} nodesById={nodesById} edgesById={edgesById} onOpenNodes={onOpenNodes} />
                  ))}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {cited.length > 0 && (
        <section>
          <SectionTitle>{t('graph.units.section.cites', { count: cited.length })}</SectionTitle>
          <ul className="mt-1.5 space-y-0.5">
            {cited.map((id) => {
              const node = nodesById.get(id)
              return (
                <li key={id}>
                  <DetailRow
                    swatch={node && <TypeMark color={palette.nodeColor(node.type)} />}
                    label={node?.name ?? id}
                    {...(node ? { after: palette.nodeLabel(node.type) } : {})}
                    onClick={() => onOpenNodes([id], unit.name)}
                  />
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </DetailPanel>
  )
}

/** What a relation rests on, indented under its row, each node openable on the map. */
function Backing({ relation, origin, nodesById, edgesById, onOpenNodes }: {
  relation: UnitRelation
  /** The unit being read, named as where the reader came from when a node opens on the map. */
  origin: string
  nodesById: ReadonlyMap<NodeId, GraphNode>
  edgesById: ReadonlyMap<EdgeId, GraphEdge>
  onOpenNodes: (ids: readonly NodeId[], origin: string) => void
}) {
  const palette = usePaletteContext()
  const nodeChip = (id: NodeId) => {
    const node = nodesById.get(id)
    return (
      <button
        key={id}
        type="button"
        onClick={() => onOpenNodes([id], origin)}
        className="inline-flex max-w-full items-center gap-1 rounded-sm px-1 py-0.5 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        {node && <TypeMark color={palette.nodeColor(node.type)} className="w-2.5" />}
        <span className="truncate">{node?.name ?? id}</span>
      </button>
    )
  }
  if (relation.nodeIds.length > 0)
    return <div className="flex flex-wrap gap-0.5 pl-7">{relation.nodeIds.map(nodeChip)}</div>
  if (relation.edgeIds.length === 0)
    return null
  return (
    <ul className="space-y-0.5 pl-7">
      {relation.edgeIds.map((id) => {
        const edge = edgesById.get(id)
        if (!edge)
          return null
        // Read in the edge's own direction, so the sentence matches the graph rather than the arrow between units.
        return (
          <li key={id} className="flex flex-wrap items-center gap-1 text-2xs">
            {nodeChip(edge.fromNodeId)}
            <span className={ROW_MARK_CLASS}>{palette.edgeLabel(edge.type)}</span>
            {nodeChip(edge.toNodeId)}
          </li>
        )
      })}
    </ul>
  )
}
