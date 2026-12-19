import type { SimulationNodeDatum } from 'd3-force'
import dagre from '@dagrejs/dagre'
import { forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import { quadtree } from 'd3-quadtree'

/** Width of a string in px, for the font a label renders in. */
export type Measure = (text: string, font: string) => number

/** CJK ideographs, kana, and full-width forms, which may break between any two characters. */
function isWide(char: string): boolean {
  const code = char.codePointAt(0) ?? 0
  return (code >= 0x3000 && code <= 0x9FFF) || (code >= 0xFF00 && code <= 0xFFEF)
}

/** Splits text into the units a line may break between, a Latin word, one wide character, or one space. */
function tokenize(text: string): string[] {
  const tokens: string[] = []
  let word = ''
  for (const char of text) {
    if (isWide(char) || /\s/.test(char)) {
      if (word)
        tokens.push(word)
      word = ''
      tokens.push(char)
    }
    else {
      word += char
    }
  }
  if (word)
    tokens.push(word)
  return tokens
}

/**
 * Wraps a title into at most `maxLines` lines no wider than `maxWidth`, ending with `…` when it had to cut.
 * CJK characters break anywhere, and Latin text breaks between words.
 */
export function wrapText(text: string, maxWidth: number, maxLines: number, font: string, measure: Measure): string[] {
  const tokens = tokenize(text)
  const lines = ['']
  for (const token of tokens) {
    const current = lines[lines.length - 1]!
    if (measure(current + token, font) <= maxWidth || !current.trim())
      lines[lines.length - 1] = current + token
    else
      lines.push(token.trimStart())
  }
  const out = lines.map(line => line.trim()).filter(Boolean)
  if (out.length <= maxLines)
    return out
  let last = out.slice(maxLines - 1).join(' ')
  while (last.length > 0 && measure(`${last}…`, font) > maxWidth)
    last = last.slice(0, -1)
  return [...out.slice(0, maxLines - 1), `${last.trimEnd()}…`]
}

/** A card's title without a trailing parenthetical, which usually repeats the name in a second language. */
export function cardTitle(name: string): string {
  const stripped = name.replace(/\s*[(（][^)）]*[)）]\s*$/, '')
  return stripped || name
}

/**
 * Splits counts into three weight tiers, at the 40th and 80th percentiles.
 * Tiers follow the spread of this graph, so a small model still shows its heaviest regions as heavy.
 */
export function weightTiers(counts: readonly number[]): (count: number) => 0 | 1 | 2 {
  const sorted = [...counts].sort((a, b) => a - b)
  const at = (p: number): number => sorted[Math.floor((sorted.length - 1) * p)] ?? 0
  const high = at(0.8)
  const mid = at(0.4)
  return count => count >= high && high > mid ? 2 : count >= mid && count > 0 && sorted.length > 1 ? 1 : 0
}

/**
 * An overview card's type size, padding, rule and composition bar at each weight tier.
 * The tier's size carries the card's weight, at one font weight throughout.
 */
export const CARD_TIERS = [
  { fs: 12, lh: 15, pad: 10, stroke: 1.25, bar: 4, max: 140 },
  { fs: 14, lh: 18, pad: 13, stroke: 2, bar: 5, max: 170 },
  { fs: 16.5, lh: 21, pad: 16, stroke: 3, bar: 7, max: 200 },
] as const

export interface WeightedLink {
  readonly a: string
  readonly b: string
  readonly weight: number
}

/**
 * The links drawn before anything is hovered.
 * Each region keeps its two strongest links, and every link of weight 3 or more stays,
 * so the overview shows the backbone and the rest wait for a hover.
 */
export function backboneLinks<T extends WeightedLink>(links: readonly T[]): Set<T> {
  const keep = new Set<T>()
  const byEnd = new Map<string, T[]>()
  for (const link of links) {
    for (const end of [link.a, link.b]) {
      const list = byEnd.get(end)
      if (list)
        list.push(link)
      else
        byEnd.set(end, [link])
    }
  }
  for (const list of byEnd.values()) {
    for (const link of [...list].sort((x, y) => y.weight - x.weight).slice(0, 2))
      keep.add(link)
  }
  for (const link of links) {
    if (link.weight >= 3)
      keep.add(link)
  }
  return keep
}

export interface Box {
  readonly id: string
  readonly w: number
  readonly h: number
}

export interface Placed {
  readonly x: number
  readonly y: number
}

interface ForceNode extends SimulationNodeDatum {
  id: string
  w: number
  h: number
  linked: boolean
}

/**
 * Keeps cards from overlapping as rectangles rather than circles,
 * so a wide title does not push its neighbours far away.
 */
function rectCollide(pad: number) {
  let nodes: ForceNode[] = []
  const force = (): void => {
    const tree = quadtree(nodes, d => d.x!, d => d.y!)
    for (const a of nodes) {
      tree.visit((quad, x0, y0, x1, y1) => {
        const b = 'data' in quad ? quad.data : undefined
        if (b && b !== a) {
          const dx = b.x! - a.x!
          const dy = b.y! - a.y!
          const ox = (a.w + b.w) / 2 + pad - Math.abs(dx)
          const oy = (a.h + b.h) / 2 + pad - Math.abs(dy)
          if (ox > 0 && oy > 0) {
            if (ox / (a.w + b.w) < oy / (a.h + b.h)) {
              const move = ox / 2 * Math.sign(dx || 1)
              a.x! -= move
              b.x! += move
            }
            else {
              const move = oy / 2 * Math.sign(dy || 1)
              a.y! -= move
              b.y! += move
            }
          }
        }
        return x0 > a.x! + a.w + pad || x1 < a.x! - a.w - pad || y0 > a.y! + a.h + pad || y1 < a.y! - a.h - pad
      })
    }
  }
  force.initialize = (next: ForceNode[]) => {
    nodes = next
  }
  return force
}

/**
 * Places region cards with a force layout, linked regions pulled together by how many edges join them.
 * The simulation runs to rest before anything renders, and d3-force seeds its positions deterministically,
 * so the same graph always lands in the same place.
 */
export function layoutOverview(boxes: readonly Box[], links: readonly WeightedLink[], drawn: ReadonlySet<WeightedLink>): Map<string, Placed> {
  const linkedIds = new Set(links.flatMap(link => [link.a, link.b]))
  const nodes: ForceNode[] = boxes.map(box => ({ id: box.id, w: box.w, h: box.h, linked: linkedIds.has(box.id) }))
  const springs = links.filter(link => drawn.has(link)).map(link => ({ source: link.a, target: link.b, weight: link.weight }))
  const simulation = forceSimulation(nodes)
    .force('link', forceLink<ForceNode, { source: string, target: string, weight: number }>(springs).id(d => d.id).distance(120).strength(link => Math.min(0.8, 0.2 + link.weight * 0.05)))
    .force('charge', forceManyBody<ForceNode>().strength(-420).distanceMax(500))
    .force('collide', rectCollide(24))
    // Unlinked regions get a stronger pull, so they settle near the rest rather than drifting to the edge.
    .force('x', forceX<ForceNode>().strength(d => d.linked ? 0.06 : 0.12))
    .force('y', forceY<ForceNode>().strength(d => d.linked ? 0.075 : 0.2))
    .stop()
  for (let tick = 0; tick < 600; tick++)
    simulation.tick()
  return new Map(nodes.map(node => [node.id, { x: node.x!, y: node.y! }]))
}

export interface LaidOutRegion {
  readonly width: number
  readonly height: number
  /** Centre of each box. */
  readonly positions: ReadonlyMap<string, Placed>
  /** Route of each edge, keyed by the id given in. */
  readonly routes: ReadonlyMap<string, readonly Placed[]>
}

export interface RouteRequest {
  readonly id: string
  readonly from: string
  readonly to: string
}

/**
 * Lays a region out left to right, each rank a step along the flow, so it reads in the direction a sentence does.
 * Top to bottom spread the same region across thousands of pixels once its leaves were many.
 */
export function layoutRegion(boxes: readonly Box[], edges: readonly RouteRequest[], ranksep = 64): LaidOutRegion {
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  // Edges between one pair are routed far enough apart that each can be hovered and picked on its own.
  // A caller whose labels are wider than the default gap between ranks widens it, so each label has room to sit.
  graph.setGraph({ rankdir: 'LR', ranksep, nodesep: 14, edgesep: 20, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const box of boxes)
    graph.setNode(box.id, { width: box.w, height: box.h })
  for (const edge of edges) {
    if (graph.hasNode(edge.from) && graph.hasNode(edge.to) && edge.from !== edge.to)
      graph.setEdge(edge.from, edge.to, {}, edge.id)
  }
  dagre.layout(graph)
  const positions = new Map<string, Placed>()
  for (const box of boxes) {
    const node = graph.node(box.id)
    positions.set(box.id, { x: node.x, y: node.y })
  }
  const routes = new Map<string, readonly Placed[]>()
  for (const edge of edges) {
    const routed = graph.edge(edge.from, edge.to, edge.id) as { points?: Placed[] } | undefined
    if (routed?.points)
      routes.set(edge.id, routed.points)
  }
  const size = graph.graph() as { width?: number, height?: number }
  return { width: size.width ?? 0, height: size.height ?? 0, positions, routes }
}

/** The point a fraction of the way along a route, measured by length. Halfway lands a label in the gap between two ranks. */
export function alongRoute(points: readonly Placed[], fraction: number): Placed {
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y))
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * fraction
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!
    if (remaining <= length && length > 0) {
      const a = points[i]!
      const b = points[i + 1]!
      const f = remaining / length
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }
    }
    remaining -= length
  }
  return points[points.length - 1] ?? { x: 0, y: 0 }
}

/** How tall an edge label's box is, for keeping labels clear of each other. */
const EDGE_LABEL_H = 14
/** Where along its route a label may sit, nearest the middle first. */
const LABEL_FRACTIONS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]

export interface PlacedLabel {
  readonly id: string
  readonly text: string
  readonly x: number
  readonly y: number
}

/**
 * Each edge's label at a point on its own route, clear of every node plate and every label already placed.
 * Edges that fan out of one node share their first stretch, so their midpoints crowd together;
 * a label tries points further along its route, and is left off when none is clear,
 * since the drawer lists every relation by name anyway.
 */
export function placeEdgeLabels(
  edges: ReadonlyArray<{ readonly id: string, readonly label: string }>,
  laid: Pick<LaidOutRegion, 'positions' | 'routes'>,
  plate: { readonly w: number, readonly h: number },
  measureLabel: (text: string) => number,
): PlacedLabel[] {
  interface Rect { l: number, r: number, t: number, b: number }
  const overlaps = (a: Rect, b: Rect): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  const taken: Rect[] = [...laid.positions.values()].map(at => ({ l: at.x - plate.w / 2, r: at.x + plate.w / 2, t: at.y - plate.h / 2, b: at.y + plate.h / 2 }))
  const placed: PlacedLabel[] = []
  for (const edge of edges) {
    const points = laid.routes.get(edge.id)
    if (!points || !edge.label)
      continue
    const half = measureLabel(edge.label) / 2 + 3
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

export interface Bounds {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** The box around boxes given by their centres, grown by `pad`, or a unit box when there are none. */
export function boundsOf(boxes: ReadonlyArray<{ x: number, y: number, w: number, h: number }>, pad: number): Bounds {
  if (boxes.length === 0)
    return { x: 0, y: 0, w: 1, h: 1 }
  const x = Math.min(...boxes.map(box => box.x - box.w / 2)) - pad
  const y = Math.min(...boxes.map(box => box.y - box.h / 2)) - pad
  const right = Math.max(...boxes.map(box => box.x + box.w / 2)) + pad
  const bottom = Math.max(...boxes.map(box => box.y + box.h / 2)) + pad
  return { x, y, w: right - x, h: bottom - y }
}

/** Each end of the links with the ends it is linked to. */
export function neighbourMap(links: ReadonlyArray<{ readonly a: string, readonly b: string }>): Map<string, Set<string>> {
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
  return neighbours
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * The zoom that fits a box into a pane and centres it, clear of `left` and `right` and a `pad` round the rest,
 * at a scale held between `min` and `max`. A box larger than the room at `min` spills evenly past both sides.
 */
export function fitTransform(box: Bounds, pane: { width: number, height: number }, room: { left: number, right: number, pad: number }, scale: { min: number, max: number }): { x: number, y: number, k: number } {
  const width = pane.width - room.left - room.right - room.pad
  const k = clamp(Math.min(width / box.w, (pane.height - room.pad * 2) / box.h), scale.min, scale.max)
  return { k, x: room.left + width / 2 - k * (box.x + box.w / 2), y: pane.height / 2 - k * (box.y + box.h / 2) }
}
