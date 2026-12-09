import type { EdgeId, GraphEdge, GraphNode, NodeId } from '@braidhq/schema'

export interface Neighborhood {
  /** Selected node and every node connected to it by one edge. Includes the selection itself. */
  readonly neighbors: ReadonlySet<NodeId>
  /** Edges that touch the selection (either endpoint). */
  readonly incidentEdges: ReadonlySet<EdgeId>
}

const EMPTY: Neighborhood = {
  neighbors: new Set<NodeId>(),
  incidentEdges: new Set<EdgeId>(),
}

/**
 * One-hop neighborhood around `selectedNodeId`.
 * Pure, the same inputs always yield equivalent sets.
 * Returns empty sets when no node is selected, so consumers do not have to null-check.
 *
 * Consumers use this to dim or hide elements outside the neighborhood.
 * The selected node is included in `neighbors`, so callers can write `neighbors.has(id)` without special-casing it.
 */
export function computeNeighborhood(
  selectedNodeId: NodeId | null,
  edges: readonly GraphEdge[],
): Neighborhood {
  if (!selectedNodeId)
    return EMPTY
  const neighbors = new Set<NodeId>([selectedNodeId])
  const incidentEdges = new Set<EdgeId>()
  for (const edge of edges) {
    if (edge.fromNodeId === selectedNodeId || edge.toNodeId === selectedNodeId) {
      incidentEdges.add(edge.id)
      neighbors.add(edge.fromNodeId)
      neighbors.add(edge.toNodeId)
    }
  }
  return { neighbors, incidentEdges }
}

/**
 * What Focus draws: the target and every node one edge from it, with the edges that touch it.
 * Every surface that offers Focus narrows through this, so each shows the same slice.
 */
export function focusSlice<S extends { readonly nodes: readonly GraphNode[], readonly edges: readonly GraphEdge[] }>(source: S, target: NodeId): S {
  const hood = computeNeighborhood(target, source.edges)
  return { ...source, nodes: source.nodes.filter(node => hood.neighbors.has(node.id)), edges: source.edges.filter(edge => hood.incidentEdges.has(edge.id)) }
}
