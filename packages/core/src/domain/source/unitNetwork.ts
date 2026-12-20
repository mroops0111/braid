import type { GraphEdge, GraphNode, NodeId, NodeTypeId, RegionIndex, UnitCrossing, UnitLinkPair, UnitNetwork, UnitNetworkUnit, UnitShare } from '@braidhq/schema'
import type { EdgeTypeDescriptor, NodeTypeDescriptor } from '../plugin/OntologyPlugin.js'
import { ancestorsOf, indexRegions, readHierarchy, unitKey } from '@braidhq/schema'
import { uriWithinUnit } from '../skill/runScope.js'

/** One unit as the network needs it, named by its source and path. */
export interface UnitSeed {
  readonly sourceId: string
  readonly path: string
  readonly name: string
}

/** A unit's text naming another unit of the same workspace, as its source loader read it. */
export interface UnitLink {
  readonly from: { readonly sourceId: string, readonly path: string }
  readonly to: { readonly sourceId: string, readonly path: string }
}

export interface UnitNetworkInput {
  readonly units: readonly UnitSeed[]
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  readonly nodeTypes: readonly Pick<NodeTypeDescriptor, 'id' | 'renderHint' | 'ubiquitous'>[]
  readonly edgeTypes: readonly Pick<EdgeTypeDescriptor, 'id' | 'dependent'>[]
  readonly links: readonly UnitLink[]
}

export type DerivedUnitNetwork = Omit<UnitNetwork, 'workspaceId'>

/**
 * How the units of a workspace relate, derived from the graph that cites them.
 *
 * Ontology-neutral.
 * Every vocabulary-specific judgement is the ontology's declaration, read here and never named.
 *
 * - **Hierarchy**: what rolls up to what, from `renderHint`
 * - **Ubiquitous**: which node types relate nothing, since nearly every unit touches them
 * - **Dependent**: which way a change travels along an edge type.
 *   An edge type that declares no dependent end, such as containment, carries nothing between units
 */
export function deriveUnitNetwork(input: UnitNetworkInput): DerivedUnitNetwork {
  const hierarchy = readHierarchy(input.nodeTypes)
  const index = indexRegions(input.nodes, input.edges, hierarchy)
  const nodesById = new Map(input.nodes.map(node => [node.id, node]))
  const ubiquitous = new Set<NodeTypeId>(input.nodeTypes.filter(type => type.ubiquitous).map(type => type.id))
  const dependentOf = new Map(input.edgeTypes.flatMap(type => (type.dependent ? [[type.id as string, type.dependent] as const] : [])))

  const citers = citationIndex(input.units, input.nodes)
  const groupOf = (id: NodeId): NodeId | undefined => groupNodeOf(id, nodesById, index)

  const units: UnitNetworkUnit[] = input.units.map((unit) => {
    const key = unitKey(unit.sourceId, unit.path)
    const nodeIds = input.nodes.filter(node => citers.get(node.id)?.includes(key)).map(node => node.id)
    const containerIds = byCount(nodeIds.flatMap(id => optionalList(index.regionOf.get(id))))
    return { key, sourceId: unit.sourceId as UnitNetworkUnit['sourceId'], path: unit.path, name: unit.name, nodeIds, containerIds }
  })

  const shares: UnitShare[] = []

  // A container is shared by whatever sits in it, and a ubiquitous node by nearly everything,
  // so neither says that two units describe the same thing.
  // A group's own citers join its `sharedGroup` below, so it is not shared twice.
  for (const node of input.nodes) {
    if (node.type === hierarchy.containerType || ubiquitous.has(node.type) || groupOf(node.id) === node.id)
      continue
    const keys = citers.get(node.id) ?? []
    if (keys.length > 1)
      shares.push({ kind: 'sharedNode', nodeId: node.id, unitKeys: keys })
  }

  // Rolled up rather than compared directly, so a unit that cites only a child of a group still joins the others in it.
  const groupCiters = new Map<NodeId, string[]>()
  for (const unit of units) {
    for (const group of unique(unit.nodeIds.flatMap(id => optionalList(groupOf(id)))))
      groupCiters.set(group, [...(groupCiters.get(group) ?? []), unit.key])
  }
  for (const [group, keys] of groupCiters) {
    if (keys.length > 1)
      shares.push({ kind: 'sharedGroup', nodeId: group, unitKeys: keys })
  }

  const crossings: UnitCrossing[] = []

  for (const edge of input.edges) {
    const dependent = dependentOf.get(edge.type)
    const from = nodesById.get(edge.fromNodeId)
    const to = nodesById.get(edge.toNodeId)
    if (!dependent || !from || !to || ubiquitous.has(from.type) || ubiquitous.has(to.type))
      continue
    // Inside one boundary the two ends are one thing, which `sharedGroup` already says.
    if ((groupOf(from.id) ?? from.id) === (groupOf(to.id) ?? to.id))
      continue
    const [changed, rechecked] = dependent === 'from' ? [to, from] : [from, to]
    const changedKeys = citers.get(changed.id) ?? []
    const recheckedKeys = citers.get(rechecked.id) ?? []
    if (changedKeys.length > 0 && recheckedKeys.length > 0)
      crossings.push({ edgeId: edge.id, changed: changedKeys, rechecked: recheckedKeys })
  }

  const known = new Set(units.map(unit => unit.key))
  const links = new Map<string, UnitLinkPair>()
  for (const link of input.links) {
    const naming = unitKey(link.from.sourceId, link.from.path)
    const named = unitKey(link.to.sourceId, link.to.path)
    // The unit that names another relies on it, so a change to the named one means re-checking the one naming it.
    if (naming !== named && known.has(naming) && known.has(named))
      links.set(`${named}\u0000${naming}`, { from: named, to: naming })
  }

  return { units, shares, crossings, links: [...links.values()] }
}

/** Which units each node's evidence lies in, by the same containment rule coverage uses. */
function citationIndex(units: readonly UnitSeed[], nodes: readonly GraphNode[]): Map<NodeId, string[]> {
  const bySource = new Map<string, UnitSeed[]>()
  for (const unit of units)
    bySource.set(unit.sourceId, [...(bySource.get(unit.sourceId) ?? []), unit])
  const citers = new Map<NodeId, string[]>()
  for (const node of nodes) {
    const keys = node.metadata.sourceReferences.flatMap(reference =>
      (bySource.get(reference.sourceId) ?? [])
        .filter(unit => uriWithinUnit(reference.location.uri, unit.path))
        .map(unit => unitKey(unit.sourceId, unit.path)))
    if (keys.length > 0)
      citers.set(node.id, unique(keys))
  }
  return citers
}

/**
 * The node one level under the container that this node rolls up to, itself when it is one.
 * A node outside the declared chain belongs to no group.
 */
function groupNodeOf(id: NodeId, nodesById: ReadonlyMap<NodeId, GraphNode>, index: RegionIndex): NodeId | undefined {
  const depthOf = (nodeId: NodeId): number | undefined => {
    const node = nodesById.get(nodeId)
    return node ? index.hierarchy.depth.get(node.type) : undefined
  }
  if (depthOf(id) === 1)
    return id
  return ancestorsOf(index, id).find(ancestor => depthOf(ancestor) === 1)
}

/** Each distinct value once, the most frequent first, and ties in the order they first appear. */
function byCount<T>(values: readonly T[]): T[] {
  const counts = new Map<T, number>()
  for (const value of values)
    counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!)
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

function optionalList<T>(value: T | undefined): T[] {
  return value === undefined ? [] : [value]
}
