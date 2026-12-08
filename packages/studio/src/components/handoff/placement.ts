import type { Clarification, GraphNode, GraphOperation, ModelSnapshot, NodeId, NodeTypeId } from '@braidhq/schema'
import type { Hierarchy, RegionIndex } from '@/components/graph/map/regions'
import { previewProposal } from '@braidhq/schema'
import { useMemo } from 'react'
import { indexRegions, readHierarchy } from '@/components/graph/map/regions'
import { useModelSnapshot, useOntology } from '@/lib/queries'

/** A node a change lands in, named from whichever graph holds it. */
export interface PlacedNode {
  readonly id: NodeId
  readonly name: string
  /** False when the proposal itself adds it, so nothing can look it up yet. */
  readonly existing: boolean
}

/**
 * Where a change lands on the map, read the way the map reads regions.
 *
 * `regions` are the container nodes the changed nodes sit in, most touched first.
 * `anchor` is the one node the change hangs under, when it has one,
 * which is what a reviewer needs to picture an addition before they open the map.
 * `leadType` is the type of the first node the change adds, updates, or removes, for the mark on a queue row.
 */
export interface Placement {
  readonly regions: readonly PlacedNode[]
  readonly anchor: PlacedNode | null
  readonly leadType: NodeTypeId | null
}

export const NO_PLACEMENT: Placement = { regions: [], anchor: null, leadType: null }

/**
 * The graph as it stands, indexed into the regions the ontology's container type draws.
 * Null until both the graph and the ontology have arrived, so nothing is placed against a half-read graph.
 */
export function useRegionIndex(workspaceId: string): { snapshot: ModelSnapshot, hierarchy: Hierarchy, index: RegionIndex } | null {
  const snapshot = useModelSnapshot(workspaceId)
  const ontology = useOntology(workspaceId)
  return useMemo(() => {
    if (!snapshot.data || !ontology.data)
      return null
    const hierarchy = readHierarchy(ontology.data.nodeTypes)
    const current = snapshot.data
    return { snapshot: current, hierarchy, index: indexRegions(current.nodes, current.edges, hierarchy) }
  }, [snapshot.data, ontology.data])
}

/**
 * Where a proposal lands, read against the graph as it stands and as it would stand.
 *
 * Added and updated nodes are placed in the projected graph, since an addition only has a region once it is drawn in.
 * Removed nodes are placed in the current one, since the projected graph no longer has them.
 * An edge-only change is placed by its two ends.
 */
export function placeProposal(
  current: ModelSnapshot,
  currentIndex: RegionIndex,
  operations: readonly GraphOperation[],
  hierarchy: Hierarchy,
): Placement {
  let preview: ReturnType<typeof previewProposal>
  try {
    preview = previewProposal(current, operations)
  }
  catch {
    // A proposal that no longer applies cleanly still reads in the list, only without a place.
    return NO_PLACEMENT
  }
  const { snapshot: next, diff } = preview
  const nextIndex = indexRegions(next.nodes, next.edges, hierarchy)
  const before = new Map(current.nodes.map(node => [node.id, node]))
  const after = new Map(next.nodes.map(node => [node.id, node]))

  const removed = new Set<NodeId>()
  const placed: NodeId[] = []
  for (const [id, kind] of diff.nodes) {
    placed.push(id)
    if (kind === 'removed')
      removed.add(id)
  }
  if (placed.length === 0) {
    const edges = new Map([...current.edges, ...next.edges].map(edge => [edge.id, edge]))
    for (const id of diff.edges.keys()) {
      const edge = edges.get(id)
      if (edge)
        placed.push(edge.fromNodeId, edge.toNodeId)
    }
  }

  // A node the map leaves unplaced, such as a rule drawn off an aggregate rather than under its declared parent,
  // still lands somewhere for a reviewer: wherever its neighbours all sit.
  const neighbours = new Map<NodeId, NodeId[]>()
  for (const edge of [...next.edges, ...current.edges]) {
    const link = (from: NodeId, to: NodeId): void => {
      const list = neighbours.get(from)
      if (list)
        list.push(to)
      else
        neighbours.set(from, [to])
    }
    link(edge.fromNodeId, edge.toNodeId)
    link(edge.toNodeId, edge.fromNodeId)
  }
  const indexOf = (id: NodeId): RegionIndex => removed.has(id) ? currentIndex : nextIndex
  const regionOf = (id: NodeId): NodeId | undefined => {
    const own = indexOf(id).regionOf.get(id)
    if (own)
      return own
    const around = new Set((neighbours.get(id) ?? []).map(other => indexOf(id).regionOf.get(other)).filter((region): region is NodeId => region !== undefined))
    return around.size === 1 ? [...around][0] : undefined
  }
  const named = (id: NodeId): PlacedNode | null => {
    const node = after.get(id) ?? before.get(id)
    return node ? { id, name: node.name, existing: before.has(id) } : null
  }

  const regions = rankRegions(placed.map(regionOf), named)

  // What each topmost addition hangs under: its declared parent, or failing that the existing nodes it is drawn to.
  // The anchor is the one node every addition shares.
  const added = [...diff.nodes].filter(([, kind]) => kind === 'added').map(([id]) => id)
  let shared = null as Set<NodeId> | null
  for (const id of added) {
    const parent = nextIndex.parentOf.get(id)
    // A node under another new node hangs wherever that one does, so only the topmost additions count.
    if (parent && diff.nodes.get(parent) === 'added')
      continue
    const under: Set<NodeId> = parent
      ? new Set([parent])
      : new Set((neighbours.get(id) ?? []).filter(other => before.has(other) && diff.nodes.get(other) !== 'removed'))
    shared = shared === null ? under : new Set([...shared].filter(other => under.has(other)))
  }
  const anchorId = shared?.size === 1
    ? [...shared][0]!
    : regions.length === 1 && regions[0]!.existing ? regions[0]!.id : null
  const anchor = anchorId ? named(anchorId) : null

  const order = ['added', 'updated', 'removed'] as const
  let leadType: NodeTypeId | null = null
  for (const kind of order) {
    const id = [...diff.nodes].find(([, each]) => each === kind)?.[0]
    const node = id ? after.get(id) ?? before.get(id) : undefined
    if (node) {
      leadType = node.type
      break
    }
  }

  return { regions, anchor, leadType }
}

/**
 * Where a clarification sits, read from the node it was filed against and the nodes its options touch.
 * Only nodes already in the graph are placed, since an option is a possibility rather than a change.
 */
export function placeClarification(
  current: ModelSnapshot,
  currentIndex: RegionIndex,
  ticket: Clarification,
): Placement {
  const byId = new Map(current.nodes.map(node => [node.id, node]))
  const ids: NodeId[] = []
  let addedType: NodeTypeId | null = null
  if (ticket.relatedNode)
    ids.push(ticket.relatedNode)
  for (const candidate of ticket.candidates) {
    for (const op of candidate.proposedOperations) {
      const touched = touchedNodes(op)
      ids.push(...touched.ids)
      addedType ??= touched.addedType
    }
  }
  const known = ids.filter(id => byId.has(id))
  const named = (id: NodeId): PlacedNode | null => {
    const node = byId.get(id)
    return node ? { id, name: node.name, existing: true } : null
  }
  const regions = rankRegions(known.map(id => currentIndex.regionOf.get(id)), named)
  const lead: GraphNode | undefined = known.map(id => byId.get(id)!).find(node => node.type !== currentIndex.hierarchy.containerType) ?? byId.get(known[0]!)
  return { regions, anchor: null, leadType: lead?.type ?? addedType }
}

/** The regions a set of placements falls in, most frequent first, the order a header should name them in. */
function rankRegions(regionIds: readonly (NodeId | undefined)[], named: (id: NodeId) => PlacedNode | null): PlacedNode[] {
  const counts = new Map<NodeId, number>()
  for (const id of regionIds) {
    if (id)
      counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => named(id))
    .filter((node): node is PlacedNode => node !== null)
}

function touchedNodes(op: GraphOperation): { ids: NodeId[], addedType: NodeTypeId | null } {
  switch (op.operation) {
    case 'addNode':
      return { ids: [], addedType: op.payload.type }
    case 'addNodes':
      return { ids: [], addedType: op.payloads[0]?.type ?? null }
    case 'removeNode':
    case 'updateNode':
      return { ids: [op.nodeId], addedType: null }
    case 'removeNodes':
      return { ids: [...op.nodeIds], addedType: null }
    case 'updateNodes':
      return { ids: op.updates.map(update => update.nodeId), addedType: null }
    case 'addEdge':
      return { ids: [op.payload.fromNodeId, op.payload.toNodeId], addedType: null }
    case 'addEdges':
      return { ids: op.payloads.flatMap(edge => [edge.fromNodeId, edge.toNodeId]), addedType: null }
    case 'removeEdge':
    case 'removeEdges':
    case 'updateEdge':
    case 'updateEdges':
      return { ids: [], addedType: null }
    default: {
      const exhaustive: never = op
      throw new Error(`Unhandled operation: ${JSON.stringify(exhaustive)}`)
    }
  }
}
