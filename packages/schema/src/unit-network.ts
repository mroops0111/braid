import { z } from 'zod'
import { EdgeId, NodeId, SourceId, WorkspaceId } from './common.js'

/**
 * How two units are related, each read off data Braid already holds.
 *
 * - **`sharedNode`**: graph nodes cite both units, so the two describe the same thing.
 * - **`sharedGroup`**: what each unit cites rolls up, through the ontology's declared hierarchy, to the same group node,
 *   the level just under the container, so the two sit in one boundary even when they cite different children of it.
 * - **`crossEdge`**: a graph edge joins nodes of two different groups, and the ontology declares which end relies on the other,
 *   so a change to one unit means re-checking the other.
 * - **`explicitLink`**: the unit's own text names the other unit, as the source loader reads it.
 *
 * A network goes out as what each relation rests on, a node and every unit citing it or an edge and the units at each end,
 * rather than as one relation per pair, since a node cited by many units would otherwise list every pair of them.
 * {@link unitRelations} expands it into pairs.
 *
 * The container level is not a relation.
 * It groups more than it links, so each unit carries its containers instead, for a surface to colour by.
 */
export const UnitRelationKind = z.enum(['sharedGroup', 'sharedNode', 'crossEdge', 'explicitLink'])
export type UnitRelationKind = z.infer<typeof UnitRelationKind>

/** Whether a relation of this kind runs one way, from the unit whose change travels to the unit that has to be re-checked. */
export function isDirectedKind(kind: UnitRelationKind): boolean {
  return kind === 'crossEdge' || kind === 'explicitLink'
}

/** A unit's key within one network. Its source and its path together name it. */
export function unitKey(sourceId: string, path: string): string {
  return `${sourceId}:${path}`
}

export const UnitNetworkUnit = z.object({
  key: z.string().min(1),
  sourceId: SourceId,
  path: z.string().min(1),
  name: z.string(),
  /** Nodes whose evidence lies in this unit. Empty for a unit nothing has been read from yet. */
  nodeIds: z.array(NodeId),
  /** Container nodes what it cites sit in, for grouping rather than linking, the one it cites most first. */
  containerIds: z.array(NodeId),
}).openapi('UnitNetworkUnit')
export type UnitNetworkUnit = z.infer<typeof UnitNetworkUnit>

/**
 * One relation between two units.
 *
 * A directed relation runs from the unit whose change travels to the unit that has to be re-checked.
 * An explicit link counts the unit that names another as relying on it, so it runs from the named unit to the one naming it.
 * An undirected one lists its two units in key order, so the same pair is never reported twice.
 */
export const UnitRelation = z.object({
  kind: UnitRelationKind,
  from: z.string().min(1),
  to: z.string().min(1),
  directed: z.boolean(),
  /** How many nodes, groups, or edges back it. */
  weight: z.number().int().positive(),
  /** The shared nodes, or the shared groups. Empty for the edge-backed and explicit kinds. */
  nodeIds: z.array(NodeId),
  /** The graph edges a cross-boundary relation rests on. */
  edgeIds: z.array(EdgeId),
})
export type UnitRelation = z.infer<typeof UnitRelation>

/** One node, or one group, and every unit that cites it. */
export const UnitShare = z.object({
  kind: UnitRelationKind.extract(['sharedGroup', 'sharedNode']),
  nodeId: NodeId,
  unitKeys: z.array(z.string().min(1)).min(2),
}).openapi('UnitShare')
export type UnitShare = z.infer<typeof UnitShare>

/** One edge that carries a change across groups, with the units citing the end that changes and the end to re-check. */
export const UnitCrossing = z.object({
  edgeId: EdgeId,
  changed: z.array(z.string().min(1)).min(1),
  rechecked: z.array(z.string().min(1)).min(1),
}).openapi('UnitCrossing')
export type UnitCrossing = z.infer<typeof UnitCrossing>

/** One unit's text naming another, run from the named unit to the one naming it, as a directed relation runs. */
export const UnitLinkPair = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
}).openapi('UnitLinkPair')
export type UnitLinkPair = z.infer<typeof UnitLinkPair>

export const UnitNetwork = z.object({
  workspaceId: WorkspaceId,
  units: z.array(UnitNetworkUnit),
  shares: z.array(UnitShare),
  crossings: z.array(UnitCrossing),
  links: z.array(UnitLinkPair),
}).openapi('UnitNetwork')
export type UnitNetwork = z.infer<typeof UnitNetwork>

/**
 * Every relation of the network as one relation per pair and kind, backed by every node or edge the pair holds of it.
 * Sorted by kind, then by the two keys.
 */
export function unitRelations(network: Pick<UnitNetwork, 'shares' | 'crossings' | 'links'>): UnitRelation[] {
  const byPair = new Map<string, UnitRelation & { nodeIds: NodeId[], edgeIds: EdgeId[] }>()
  const add = (kind: UnitRelationKind, from: string, to: string, backing: { nodeId?: NodeId, edgeId?: EdgeId }): void => {
    const id = `${kind}\u0000${from}\u0000${to}`
    const relation = byPair.get(id) ?? { kind, from, to, directed: isDirectedKind(kind), weight: 1, nodeIds: [], edgeIds: [] }
    if (backing.nodeId)
      relation.nodeIds.push(backing.nodeId)
    if (backing.edgeId)
      relation.edgeIds.push(backing.edgeId)
    // An explicit link rests on the text rather than on nodes or edges, and counts once.
    relation.weight = Math.max(relation.nodeIds.length + relation.edgeIds.length, 1)
    byPair.set(id, relation)
  }
  for (const share of network.shares) {
    const keys = [...share.unitKeys].sort()
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++)
        add(share.kind, keys[i]!, keys[j]!, { nodeId: share.nodeId })
    }
  }
  for (const crossing of network.crossings) {
    for (const from of crossing.changed) {
      for (const to of crossing.rechecked) {
        if (from !== to)
          add('crossEdge', from, to, { edgeId: crossing.edgeId })
      }
    }
  }
  for (const link of network.links)
    add('explicitLink', link.from, link.to, {})
  const order = UnitRelationKind.options
  return [...byPair.values()]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
}
