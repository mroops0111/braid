import type { GraphNode, ModelSnapshot, NodeId } from '@braidhq/schema'
import type { Hierarchy, RegionIndex } from './regions'
import { useMemo } from 'react'
import { useModelSnapshot, useOntology } from '@/lib/queries'
import { indexRegions, readHierarchy } from './regions'

/** The graph as it stands, indexed into the regions the ontology's container type draws, as the map draws them. */
export interface RegionView {
  readonly snapshot: ModelSnapshot
  readonly hierarchy: Hierarchy
  readonly index: RegionIndex
  readonly byId: ReadonlyMap<NodeId, GraphNode>
}

/**
 * The workspace's regions, shared by every surface that groups or places things by region.
 * Null until both the graph and the ontology have arrived, so nothing is placed against a half-read graph.
 */
export function useRegionIndex(workspaceId: string): RegionView | null {
  const snapshot = useModelSnapshot(workspaceId)
  const ontology = useOntology(workspaceId)
  return useMemo(() => {
    if (!snapshot.data || !ontology.data)
      return null
    const current = snapshot.data
    const hierarchy = readHierarchy(ontology.data.nodeTypes)
    return {
      snapshot: current,
      hierarchy,
      index: indexRegions(current.nodes, current.edges, hierarchy),
      byId: new Map(current.nodes.map(node => [node.id, node])),
    }
  }, [snapshot.data, ontology.data])
}
