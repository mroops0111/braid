import type {
  EdgeId,
  ModelSnapshot,
  NodeId,
  ValidationCode,
  ValidationIssue,
} from '@braidhq/schema'

/**
 * A framework invariant, kept as defense in depth on edge integrity.
 * `Model.preview` already rejects edges whose endpoints are missing,
 * but a corrupt JSONL stream or a buggy storage adapter, could still land us in a state with dangling edges.
 * Surface that loudly rather than letting queries return bad neighbours.
 *
 * Not a plugin, the host runs it unconditionally as a framework invariant.
 */
export function validateOrphanEdges(snapshot: ModelSnapshot): readonly ValidationIssue[] {
  return danglingEnds(snapshot).map(end => end.issue)
}

/**
 * The orphans `after` holds that `before` did not, such as an edge pointed at a missing node.
 *
 * An orphan counts as held already only when the same edge misses the same end at the same node,
 * so an edge pointed from one missing node at another missing one still counts as new.
 */
export function orphanEdgesIntroduced(before: ModelSnapshot, after: ModelSnapshot): readonly ValidationIssue[] {
  const held = new Set(danglingEnds(before).map(end => end.key))
  return danglingEnds(after).filter(end => !held.has(end.key)).map(end => end.issue)
}

/** Each end of an edge that names a node the graph lacks, with a key made of the issue's code, the edge, and the missing node. */
function danglingEnds(snapshot: ModelSnapshot): { key: string, issue: ValidationIssue }[] {
  const nodeIds = new Set(snapshot.nodes.map(node => node.id))
  return snapshot.edges.flatMap((edge) => {
    const ends = [
      { side: 'source', nodeId: edge.fromNodeId },
      { side: 'target', nodeId: edge.toNodeId },
    ] as const
    return ends.filter(end => !nodeIds.has(end.nodeId)).map(end => dangling(edge.id, end.side, end.nodeId))
  })
}

function dangling(edgeId: EdgeId, side: 'source' | 'target', nodeId: NodeId): { key: string, issue: ValidationIssue } {
  const code = `edge.dangling-${side}` as ValidationCode
  return {
    key: [code, edgeId, nodeId].join('|'),
    issue: {
      code,
      severity: 'error',
      message: `Edge "${edgeId}" references ${side} node "${nodeId}" which does not exist.`,
      edgeId,
    },
  }
}
