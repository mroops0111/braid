import type { Clarification, EdgeId, GraphEdge, GraphNode, GraphOperation, ModelSnapshot, NodeId, NodeTypeDescriptor } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { indexRegions, readHierarchy } from '../../../src/components/graph/map/regions'
import { placeClarification, placeProposal } from '../../../src/components/handoff/placement'

function node(id: string, type: string, name = id): GraphNode {
  return { id: id as NodeId, type, name, status: 'draft', metadata: { sourceReferences: [] } } as unknown as GraphNode
}

function edge(id: string, type: string, from: string, to: string): GraphEdge {
  return { id: id as EdgeId, type, fromNodeId: from as NodeId, toNodeId: to as NodeId, metadata: { sourceReferences: [] } } as unknown as GraphEdge
}

// A region holds an aggregate, which holds a command.
// A rule hangs under a command, but is often drawn off an aggregate.
const hierarchy = readHierarchy([
  { id: 'context', renderHint: { container: true } },
  { id: 'aggregate', renderHint: { expandedUnder: 'context' } },
  { id: 'command', renderHint: { expandedUnder: 'aggregate' } },
  { id: 'rule', renderHint: { expandedUnder: 'command' } },
] as unknown as NodeTypeDescriptor[])

const current: ModelSnapshot = {
  nodes: [node('ctx', 'context', 'Identity'), node('agg', 'aggregate', 'Mobile ID'), node('ctx2', 'context', 'Billing'), node('agg2', 'aggregate', 'Invoice')],
  edges: [edge('e1', 'contains', 'ctx', 'agg'), edge('e2', 'contains', 'ctx2', 'agg2')],
}
const index = indexRegions(current.nodes, current.edges, hierarchy)

describe('placeProposal', () => {
  it('anchors additions on the one node they all hang off, even off their declared parent', () => {
    const ops = [
      { operation: 'addNode', payload: { id: 'r1', type: 'rule', name: 'Format', status: 'draft' } },
      { operation: 'addNode', payload: { id: 'r2', type: 'rule', name: 'Check Digit', status: 'draft' } },
      { operation: 'addEdge', payload: { id: 'e3', type: 'constrainedBy', fromNodeId: 'agg', toNodeId: 'r1' } },
      { operation: 'addEdge', payload: { id: 'e4', type: 'constrainedBy', fromNodeId: 'agg', toNodeId: 'r2' } },
    ] as GraphOperation[]
    const placement = placeProposal(current, index, ops, hierarchy)
    expect(placement.regions.map(region => region.name)).toEqual(['Identity'])
    expect(placement.anchor?.name).toBe('Mobile ID')
    expect(placement.leadType).toBe('rule')
  })

  it('names every region a change spans, and anchors on none of them', () => {
    const ops = [
      { operation: 'updateNode', nodeId: 'agg', patch: { name: 'Mobile ID 2' } },
      { operation: 'updateNode', nodeId: 'agg2', patch: { name: 'Invoice 2' } },
    ] as GraphOperation[]
    const placement = placeProposal(current, index, ops, hierarchy)
    expect(placement.regions.map(region => region.id).sort()).toEqual(['ctx', 'ctx2'])
    expect(placement.anchor).toBeNull()
    expect(placement.leadType).toBe('aggregate')
  })

  it('places a removal in the graph as it stands', () => {
    const ops = [{ operation: 'removeNode', nodeId: 'agg2' }] as GraphOperation[]
    const placement = placeProposal(current, index, ops, hierarchy)
    expect(placement.regions.map(region => region.name)).toEqual(['Billing'])
  })
})

describe('placeClarification', () => {
  it('reads the region from the node the question was filed against', () => {
    const ticket = { relatedNode: 'agg2', candidates: [] } as unknown as Clarification
    const placement = placeClarification(current, index, ticket)
    expect(placement.regions.map(region => region.name)).toEqual(['Billing'])
    expect(placement.leadType).toBe('aggregate')
  })
})
