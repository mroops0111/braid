import type { EdgeId, NodeId } from '@braidhq/schema'
import { useMemo } from 'react'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { EdgeDetailPanel } from '../EdgeDetailPanel'
import { useLiveGraphDataSource } from '../GraphDataSource'
import { focusSlice } from '../neighborhood'
import { NodeDetailPanel } from '../NodeDetailPanel'
import { NODE_DETAIL_ASIDE_WIDTH, OVERLAY_ASIDE_CLASS } from '../styleTokens'
import { useNodeNeighbors } from '../useNodeNeighbors'
import { PaletteProvider, usePalette } from '../usePalette'
import { SubgraphMap } from './SubgraphMap'

const MD_QUERY = '(min-width: 768px)'

/**
 * The graph map under Focus, drawing the focused node and the nodes one step from it, laid out afresh,
 * with the picked node's detail over the right edge as the region map shows it.
 * A proposal's map narrows through the same `focusSlice`, so Focus draws the same slice everywhere.
 */
export function FocusedMap({ workspaceId, target, selectedNodeId, onSelectNode, selectedEdgeId, onSelectEdge, onOpenUnit }: {
  workspaceId: string
  target: NodeId
  selectedNodeId: NodeId | null
  onSelectNode: (id: NodeId | null) => void
  selectedEdgeId: EdgeId | null
  onSelectEdge: (id: EdgeId | null) => void
  onOpenUnit?: (key: string) => void
}) {
  const live = useLiveGraphDataSource(workspaceId)
  const slice = useMemo(() => focusSlice(live, target), [live, target])
  const roomBeside = useMediaQuery(MD_QUERY)
  const palette = usePalette(workspaceId)
  const neighbours = useNodeNeighbors(live.nodes, live.edges, selectedNodeId)
  const selectedNode = selectedNodeId ? neighbours.nodesById.get(selectedNodeId) ?? null : null
  const selectedEdge = selectedEdgeId ? live.edges.find(edge => edge.id === selectedEdgeId) ?? null : null
  const drawerOpen = selectedNode !== null || selectedEdge !== null
  // The drawer covers the map's right edge from md, and all of it below, so the fit leaves that much out.
  const covered = drawerOpen ? (roomBeside ? NODE_DETAIL_ASIDE_WIDTH : Number.POSITIVE_INFINITY) : 0
  return (
    <PaletteProvider value={palette}>
      <div className="relative h-full p-4">
        <SubgraphMap
          workspaceId={workspaceId}
          source={slice}
          emphasizeAdded={false}
          framed
          coveredRight={covered}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdgeId}
          onSelectNode={onSelectNode}
          onSelectEdge={onSelectEdge}
        />
        {drawerOpen && (
          <aside className={OVERLAY_ASIDE_CLASS}>
            {selectedNode
              ? (
                  <NodeDetailPanel
                    node={selectedNode}
                    nodesById={neighbours.nodesById}
                    incoming={neighbours.incoming}
                    outgoing={neighbours.outgoing}
                    onClose={() => onSelectNode(null)}
                    onSelectNode={id => onSelectNode(id)}
                    {...(onOpenUnit ? { units: { workspaceId, onOpenUnit } } : {})}
                  />
                )
              : selectedEdge && (
                <EdgeDetailPanel
                  edge={selectedEdge}
                  fromNode={neighbours.nodesById.get(selectedEdge.fromNodeId)}
                  toNode={neighbours.nodesById.get(selectedEdge.toNodeId)}
                  onClose={() => onSelectEdge(null)}
                  onSelectNode={id => onSelectNode(id)}
                />
              )}
          </aside>
        )}
      </div>
    </PaletteProvider>
  )
}
