import type { GraphEdge, GraphNode, NodeId, NodeTypeDescriptor, NodeTypeId } from '@braidhq/schema'

/**
 * The containment hierarchy an ontology declares through `renderHint`.
 *
 * `container` names the type a reader thinks in regions of, and `expandedUnder` names each type's parent type.
 * The map reads only these,
 * so a new ontology gets regions and folding without any Studio code that knows its vocabulary.
 */
export interface Hierarchy {
  readonly containerType: NodeTypeId | null
  readonly parentType: ReadonlyMap<NodeTypeId, NodeTypeId>
  /**
   * Steps below the container. The container is 0, its direct children 1, and so on.
   * Types outside the chain are absent.
   */
  readonly depth: ReadonlyMap<NodeTypeId, number>
}

export function readHierarchy(nodeTypes: readonly NodeTypeDescriptor[]): Hierarchy {
  const containerType = nodeTypes.find(type => type.renderHint?.container)?.id ?? null
  const parentType = new Map<NodeTypeId, NodeTypeId>()
  for (const type of nodeTypes) {
    const parent = type.renderHint?.expandedUnder
    if (parent && parent !== type.id)
      parentType.set(type.id, parent)
  }
  const depth = new Map<NodeTypeId, number>()
  if (containerType)
    depth.set(containerType, 0)
  // Walks each chain up to the container. A chain that never reaches it, or loops, stays out of the hierarchy.
  for (const type of nodeTypes) {
    const seen = new Set<NodeTypeId>()
    let current: NodeTypeId | undefined = type.id
    let steps = 0
    while (current && current !== containerType && !seen.has(current)) {
      seen.add(current)
      current = parentType.get(current)
      steps++
    }
    if (current === containerType && containerType)
      depth.set(type.id, steps)
  }
  return { containerType, parentType, depth }
}

/** Which region every node belongs to, and which node it sits under. */
export interface RegionIndex {
  readonly hierarchy: Hierarchy
  /** Container node ids, in snapshot order. */
  readonly regions: readonly NodeId[]
  readonly regionOf: ReadonlyMap<NodeId, NodeId>
  /** The node each hierarchy member sits under. Nodes outside the declared chain have no parent. */
  readonly parentOf: ReadonlyMap<NodeId, NodeId>
  readonly members: ReadonlyMap<NodeId, readonly NodeId[]>
}

export function indexRegions(nodes: readonly GraphNode[], edges: readonly GraphEdge[], hierarchy: Hierarchy): RegionIndex {
  const typeOf = new Map(nodes.map(node => [node.id, node.type]))
  const neighbours = new Map<NodeId, Array<{ id: NodeId, parentFirst: boolean }>>()
  const link = (from: NodeId, to: NodeId, parentFirst: boolean): void => {
    const list = neighbours.get(from)
    if (list)
      list.push({ id: to, parentFirst })
    else
      neighbours.set(from, [{ id: to, parentFirst }])
  }
  for (const edge of edges) {
    if (!typeOf.has(edge.fromNodeId) || !typeOf.has(edge.toNodeId))
      continue
    // Seen from the child, an edge whose source is the candidate parent points down the hierarchy.
    link(edge.toNodeId, edge.fromNodeId, true)
    link(edge.fromNodeId, edge.toNodeId, false)
  }

  const regionOf = new Map<NodeId, NodeId>()
  const parentOf = new Map<NodeId, NodeId>()
  const regions: NodeId[] = []
  for (const node of nodes) {
    if (node.type === hierarchy.containerType) {
      regions.push(node.id)
      regionOf.set(node.id, node.id)
    }
  }

  // Parents are placed before their children, so one pass per depth settles every chain.
  const byDepth = [...hierarchy.depth.entries()].filter(([, depth]) => depth > 0).sort((a, b) => a[1] - b[1])
  for (const [type] of byDepth) {
    const parent = hierarchy.parentType.get(type)
    for (const node of nodes) {
      if (node.type !== type)
        continue
      const candidates = (neighbours.get(node.id) ?? []).filter(other => typeOf.get(other.id) === parent && regionOf.has(other.id))
      const chosen = candidates.find(other => other.parentFirst) ?? candidates[0]
      if (chosen) {
        parentOf.set(node.id, chosen.id)
        regionOf.set(node.id, regionOf.get(chosen.id)!)
      }
    }
  }

  // A node outside the chain joins a region only when every placed neighbour agrees on it.
  // A node shared across regions, such as a role many of them use, stays unplaced and shows as a link out.
  for (const node of nodes) {
    if (regionOf.has(node.id) || hierarchy.depth.has(node.type))
      continue
    const seen = new Set((neighbours.get(node.id) ?? []).map(other => regionOf.get(other.id)).filter((region): region is NodeId => region !== undefined))
    if (seen.size === 1)
      regionOf.set(node.id, [...seen][0]!)
  }

  const members = new Map<NodeId, NodeId[]>(regions.map(region => [region, []]))
  for (const node of nodes) {
    const region = regionOf.get(node.id)
    if (region)
      members.get(region)!.push(node.id)
  }
  return { hierarchy, regions, regionOf, parentOf, members }
}

export interface RegionLink {
  readonly a: NodeId
  readonly b: NodeId
  /** Edges between the two regions, either direction. */
  readonly weight: number
}

export function regionLinks(index: RegionIndex, edges: readonly GraphEdge[]): RegionLink[] {
  const weights = new Map<string, RegionLink>()
  for (const edge of edges) {
    const from = index.regionOf.get(edge.fromNodeId)
    const to = index.regionOf.get(edge.toNodeId)
    if (!from || !to || from === to)
      continue
    const [a, b] = from < to ? [from, to] : [to, from]
    const key = `${a}\u0000${b}`
    const current = weights.get(key)
    weights.set(key, { a, b, weight: (current?.weight ?? 0) + 1 })
  }
  return [...weights.values()]
}

/** Every node above this one in the hierarchy, nearest first. */
export function ancestorsOf(index: RegionIndex, id: NodeId): NodeId[] {
  const out: NodeId[] = []
  const seen = new Set<NodeId>()
  let current = index.parentOf.get(id)
  while (current && !seen.has(current)) {
    seen.add(current)
    out.push(current)
    current = index.parentOf.get(current)
  }
  return out
}

/** The children of one node, drawn as a single folded node until it is opened. */
export interface Stack {
  readonly id: string
  readonly parent: NodeId
  /** The direct children the stack stands for. */
  readonly children: readonly NodeId[]
  /** Everything the stack hides, children and their descendants. */
  readonly hidden: readonly NodeId[]
}

export interface FoldedRegion {
  readonly visible: readonly NodeId[]
  readonly stacks: readonly Stack[]
}

export interface FoldOptions {
  readonly typeOf: (id: NodeId) => NodeTypeId | undefined
  readonly hiddenTypes: ReadonlySet<NodeTypeId>
  /** Nodes whose children are shown. */
  readonly expanded: ReadonlySet<NodeId>
  /** Upper bound on drawn nodes and stacks before the fold climbs a level. */
  readonly budget: number
}

/**
 * Folds a region from the bottom of the hierarchy up, until it fits the budget.
 *
 * The deepest level folds first, so leaves such as rules sit behind the node they hang off.
 * When that is still too many, the next level folds too, and so on.
 * A region's direct children never fold, so opening a region always shows its first level.
 * An expanded node keeps its children on show, whatever level the fold reached.
 */
/** The fewest nodes folded into a stack. A smaller group is drawn as it is. */
const MIN_STACK = 3

export function foldRegion(index: RegionIndex, region: NodeId, options: FoldOptions): FoldedRegion {
  const { typeOf, hiddenTypes, expanded, budget } = options
  const inRegion = (index.members.get(region) ?? []).filter((id) => {
    const type = typeOf(id)
    return type !== undefined && !hiddenTypes.has(type)
  })
  const present = new Set(inRegion)
  const children = new Map<NodeId, NodeId[]>()
  for (const id of inRegion) {
    const parent = index.parentOf.get(id)
    if (parent && present.has(parent)) {
      const list = children.get(parent)
      if (list)
        list.push(id)
      else
        children.set(parent, [id])
    }
  }
  const depthOf = (id: NodeId): number => index.hierarchy.depth.get(typeOf(id)!) ?? -1
  const descendants = (id: NodeId): NodeId[] => {
    const out: NodeId[] = []
    const queue = [...(children.get(id) ?? [])]
    while (queue.length > 0) {
      const next = queue.shift()!
      out.push(next)
      queue.push(...(children.get(next) ?? []))
    }
    return out
  }

  // The leaf level comes from the declared hierarchy, so hiding the leaf type shows its parents rather than folding them.
  const maxDepth = Math.max(0, ...index.hierarchy.depth.values())
  let stacks: Stack[] = []
  let hidden = new Set<NodeId>()
  // `level` is the depth of the parents whose children fold. It climbs while the region is over budget.
  for (let level = maxDepth - 1; level >= 1; level--) {
    const nextStacks = stacks.filter(stack => depthOf(stack.parent) > level)
    const nextHidden = new Set(hidden)
    for (const id of inRegion) {
      if (depthOf(id) !== level || expanded.has(id) || nextHidden.has(id))
        continue
      const kids = children.get(id)
      if (!kids || kids.length === 0)
        continue
      const under = descendants(id)
      // A stack of one or two hides as much as it saves, and asks for a click to see what two plates would have shown.
      if (under.length < MIN_STACK)
        continue
      for (const each of under)
        nextHidden.add(each)
      nextStacks.push({ id: `stack:${id}`, parent: id, children: kids, hidden: under })
    }
    const kept = nextStacks.filter(stack => !nextHidden.has(stack.parent))
    stacks = kept
    hidden = nextHidden
    const drawn = inRegion.length - hidden.size + stacks.length
    if (drawn <= budget)
      break
  }
  return { visible: inRegion.filter(id => !hidden.has(id)), stacks }
}
