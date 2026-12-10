import type { EdgeId, NodeId } from '@braidhq/schema'
import { useCallback, useState } from 'react'
import { useMutualExclusionPair } from '@/lib/useMutualExclusionPair'

/**
 * Where focus stands after a node is picked, or the selection is cleared with null.
 * A pick moves a focus that is on to the picked node, and clearing the selection leaves it where it was.
 */
export function focusAfterPick(current: NodeId | null, picked: NodeId | null): NodeId | null {
  return current !== null && picked !== null ? picked : current
}

/**
 * A graph selection, and the node that focus narrows the view to, along with the nodes one step from it.
 * Every surface that offers Focus reads it from here, so it behaves the same on the map, the table and a proposal.
 *
 * - Focus turns on for the selected node, and only with one, since without a node it would narrow to nothing.
 * - Picking another node while focused moves focus to it, so the reader walks the graph one hop at a time.
 * - Closing the detail keeps the focused slice in view, since where the detail covers the view, closing it is how the slice is seen.
 *   Only turning Focus off brings back the whole graph.
 */
export function useFocusedSelection() {
  const [selectedNodeId, setSelectedNodeIdRaw, selectedEdgeId, setSelectedEdgeId]
    = useMutualExclusionPair<NodeId, EdgeId>()
  const [focusTarget, setFocusTarget] = useState<NodeId | null>(null)

  const setSelectedNodeId = useCallback((nodeId: NodeId | null) => {
    setSelectedNodeIdRaw(nodeId)
    setFocusTarget(current => focusAfterPick(current, nodeId))
  }, [setSelectedNodeIdRaw])

  const setFocusMode = useCallback((next: boolean) => {
    setFocusTarget(next ? selectedNodeId : null)
  }, [selectedNodeId])

  return { selectedNodeId, setSelectedNodeId, selectedEdgeId, setSelectedEdgeId, focusMode: focusTarget !== null, focusTarget, setFocusMode }
}
