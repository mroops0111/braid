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
 * The container level is not a relation.
 * It groups more than it links, so each unit carries its containers instead, for a surface to colour by.
 */
export const UnitRelationKind = z.enum(['sharedNode', 'sharedGroup', 'crossEdge', 'explicitLink'])
export type UnitRelationKind = z.infer<typeof UnitRelationKind>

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
 * A directed relation runs from the unit whose change travels to the unit that has to be re-checked,
 * or, for an explicit link, from the unit that names to the unit it names.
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
}).openapi('UnitRelation')
export type UnitRelation = z.infer<typeof UnitRelation>

export const UnitNetwork = z.object({
  workspaceId: WorkspaceId,
  units: z.array(UnitNetworkUnit),
  relations: z.array(UnitRelation),
}).openapi('UnitNetwork')
export type UnitNetwork = z.infer<typeof UnitNetwork>
