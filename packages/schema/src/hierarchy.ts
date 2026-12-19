import type { NodeId } from './common.js'
import type { GraphEdge, GraphNode } from './model.js'
import type { NodeTypeDescriptor, NodeTypeId } from './ontology.js'

/**
 * The containment hierarchy an ontology declares through `renderHint`.
 *
 * `container` names the type a reader thinks in regions of, and `expandedUnder` names each type's parent type.
 * Studio's map and the unit network read only these,
 * so a new ontology gets regions, folding, and roll-up without any code that knows its vocabulary.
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

export function readHierarchy(nodeTypes: readonly Pick<NodeTypeDescriptor, 'id' | 'renderHint'>[]): Hierarchy {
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
