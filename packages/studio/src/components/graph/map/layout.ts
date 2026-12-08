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
export function layoutRegion(boxes: readonly Box[], edges: readonly RouteRequest[]): LaidOutRegion {
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  graph.setGraph({ rankdir: 'LR', ranksep: 64, nodesep: 14, edgesep: 8, marginx: 20, marginy: 20 })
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
