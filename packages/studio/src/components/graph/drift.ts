import type { DriftIssue, GraphNode } from '@braidhq/schema'

/**
 * The drifts a reader has not already settled.
 *
 * Acknowledgement is recorded as the description the drift was raised with,
 * which is the same match the evidence validator makes,
 * so a node and an apply gate never disagree about what is still open.
 */
export function unacknowledgedDrifts(node: GraphNode): readonly DriftIssue[] {
  const acknowledged = new Set(node.metadata.acknowledgedDrifts ?? [])
  return (node.metadata.driftIssues ?? []).filter(drift => !acknowledged.has(drift.description))
}
