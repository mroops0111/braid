import type { NodeId, NodeTypeId } from '@braidhq/schema'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { scopeGraph } from '@/pages/GraphTable'

const nodes = [
  makeNode('ctx', { type: 'boundedContext' as NodeTypeId }),
  makeNode('agg', { type: 'aggregate' as NodeTypeId }),
  makeNode('cmd', { type: 'command' as NodeTypeId }),
  makeNode('far', { type: 'aggregate' as NodeTypeId }),
]
const edges = [makeEdge('ctx-agg', 'ctx', 'agg'), makeEdge('agg-cmd', 'agg', 'cmd'), makeEdge('agg-far', 'agg', 'far')]

describe('scopeGraph', () => {
  it('keeps everything when the map has not narrowed', () => {
    expect(scopeGraph(nodes, edges, undefined)).toEqual({ nodes, edges })
  })

  it('keeps the open region\'s nodes, and only edges with both ends inside it', () => {
    const scoped = scopeGraph(nodes, edges, { regionName: 'Ctx', memberIds: new Set(['ctx', 'agg', 'cmd'] as NodeId[]), hiddenTypes: new Set() })
    expect(scoped.nodes.map(node => node.id)).toEqual(['ctx', 'agg', 'cmd'])
    expect(scoped.edges.map(edge => edge.id)).toEqual(['ctx-agg', 'agg-cmd'])
  })

  it('drops the types the legend hides, with their edges', () => {
    const scoped = scopeGraph(nodes, edges, { hiddenTypes: new Set(['command'] as NodeTypeId[]) })
    expect(scoped.nodes.map(node => node.id)).toEqual(['ctx', 'agg', 'far'])
    expect(scoped.edges.map(edge => edge.id)).toEqual(['ctx-agg', 'agg-far'])
  })
})
