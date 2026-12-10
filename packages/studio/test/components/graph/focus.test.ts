import type { EdgeId, EdgeTypeId, GraphEdge, GraphNode, NodeId, NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { focusSlice } from '@/components/graph/neighborhood'
import { focusAfterPick } from '@/components/graph/useFocusedSelection'

const id = (value: string): NodeId => value as NodeId

function node(value: string): GraphNode {
  return { id: id(value), type: 'aggregate' as NodeTypeId, name: value, status: 'draft' } as unknown as GraphNode
}

function edge(value: string, from: string, to: string): GraphEdge {
  return { id: value as EdgeId, type: 'contains' as EdgeTypeId, fromNodeId: id(from), toNodeId: id(to), metadata: { sourceReferences: [] } }
}

describe('focusAfterPick', () => {
  it('moves a focus that is on to the node picked next', () => {
    expect(focusAfterPick(id('a'), id('b'))).toBe('b')
  })

  it('keeps the focus when the selection is cleared', () => {
    expect(focusAfterPick(id('a'), null)).toBe('a')
  })

  it('leaves focus off when a node is picked without it', () => {
    expect(focusAfterPick(null, id('b'))).toBeNull()
  })
})

describe('focusSlice', () => {
  it('keeps the target, the nodes one edge from it, and the edges that touch it', () => {
    const source = {
      nodes: ['a', 'b', 'c', 'd'].map(node),
      edges: [edge('ab', 'a', 'b'), edge('ca', 'c', 'a'), edge('bd', 'b', 'd')],
    }
    const slice = focusSlice(source, id('a'))
    expect(slice.nodes.map(n => n.id)).toEqual(['a', 'b', 'c'])
    expect(slice.edges.map(e => e.id)).toEqual(['ab', 'ca'])
  })
})
