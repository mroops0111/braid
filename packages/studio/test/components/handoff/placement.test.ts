import type { Clarification, EdgeTypeId, GraphEdge, GraphNode, GraphOperation, ModelSnapshot, NodeId, NodeTypeDescriptor, NodeTypeId, WorkspaceId } from '@braidhq/schema'
import { makeClarification, makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { indexRegions, readHierarchy } from '../../../src/components/graph/map/regions'
import { placeClarification, placeProposal } from '../../../src/components/handoff/placement'

function node(id: string, type: string, name = id): GraphNode {
  return makeNode(id, { type: type as NodeTypeId, name })
}

function edge(id: string, type: string, from: string, to: string): GraphEdge {
  return makeEdge(id, from, to, { type: type as EdgeTypeId })
}

function nodeType(id: string, renderHint: NodeTypeDescriptor['renderHint']): NodeTypeDescriptor {
  return { id: id as NodeTypeId, label: { en: id }, renderHint }
}

// A region holds an aggregate, which holds a command.
// A rule hangs under a command, but is often drawn off an aggregate.
const hierarchy = readHierarchy([
  nodeType('context', { container: true }),
  nodeType('aggregate', { expandedUnder: 'context' as NodeTypeId }),
  nodeType('command', { expandedUnder: 'aggregate' as NodeTypeId }),
  nodeType('rule', { expandedUnder: 'command' as NodeTypeId }),
])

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
    const ticket: Clarification = { ...makeClarification('w-1' as WorkspaceId).toData(), relatedNode: 'agg2' as NodeId }
    const placement = placeClarification(current, index, ticket)
    expect(placement.regions.map(region => region.name)).toEqual(['Billing'])
    expect(placement.leadType).toBe('aggregate')
  })
})
