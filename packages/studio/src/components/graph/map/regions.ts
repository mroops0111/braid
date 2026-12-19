import type { GraphEdge, NodeId, NodeTypeId, RegionIndex } from '@braidhq/schema'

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
