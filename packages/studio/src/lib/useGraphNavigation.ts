import type { EdgeId, NodeId } from '@braidhq/schema'
import { createContext, useContext } from 'react'

/**
 * Cross-tab navigation hook.
 * Provided by `App.tsx`, consumed by views such as proposal validation issues,
 * that want to deep-link into the Graph tab focused on a node, an edge, or its drift.
 */
export interface GraphNavigation {
  focusNode: (id: NodeId) => void
  /** Opens the edge's detail, on the map inside the region its source sits in, or in the table. */
  focusEdge: (id: EdgeId) => void
  /**
   * Open the graph showing only these nodes and one hop around them.
   *
   * A set rather than a node,
   * because what a reader wants to see is often a slice, such as everything one document put into the model.
   * Drawing that in a side panel makes it too small to read,
   * and the graph surface is already the thing built to show it.
   */
  focusNodes: (ids: readonly NodeId[], origin: string) => void
  /**
   * Open the map on its overview with the drift drawer open,
   * which lists every recorded drift by region, so a reader can walk them from where they sit.
   */
  openDrift: () => void
}

export const GraphNavigationContext = createContext<GraphNavigation | null>(null)

export function useGraphNavigation(): GraphNavigation | null {
  return useContext(GraphNavigationContext)
}
