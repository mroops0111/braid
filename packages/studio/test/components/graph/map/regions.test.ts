import type { GraphEdge, GraphNode, NodeId, NodeTypeDescriptor, NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { ancestorsOf, foldRegion, indexRegions, readHierarchy, regionLinks } from '../../../../src/components/graph/map/regions'

function type(id: string, renderHint?: NodeTypeDescriptor['renderHint']): NodeTypeDescriptor {
  return { id: id as NodeTypeId, label: { en: id }, ...(renderHint ? { renderHint } : {}) }
}

const DDD_TYPES = [
  type('boundedContext', { container: true }),
  type('aggregate', { expandedUnder: 'boundedContext' as NodeTypeId }),
  type('command', { expandedUnder: 'aggregate' as NodeTypeId }),
  type('rule', { expandedUnder: 'command' as NodeTypeId }),
  type('actor'),
  type('policy'),
]

function node(id: string, nodeType: string): GraphNode {
  return { id: id as NodeId, name: id, type: nodeType as NodeTypeId, status: 'draft', metadata: { sourceReferences: [] } }
}

let edgeCount = 0
function edge(from: string, edgeType: string, to: string): GraphEdge {
  edgeCount++
  return { id: `e${edgeCount}` as GraphEdge['id'], fromNodeId: from as NodeId, toNodeId: to as NodeId, type: edgeType as GraphEdge['type'], metadata: { sourceReferences: [] } }
}

/**
 * Two regions.
 * Sales has one aggregate with two commands, one with a single rule and one with three.
 * Billing has one aggregate and one command.
 * An actor performs commands in both, and a policy sits wholly inside Sales.
 */
const NODES = [
  node('ctx.sales', 'boundedContext'),
  node('ctx.billing', 'boundedContext'),
  node('agg.order', 'aggregate'),
  node('agg.invoice', 'aggregate'),
  node('cmd.place', 'command'),
  node('cmd.cancel', 'command'),
  node('cmd.bill', 'command'),
  node('rule.minimum', 'rule'),
  node('rule.window', 'rule'),
  node('rule.refund', 'rule'),
  node('rule.deadline', 'rule'),
  node('actor.buyer', 'actor'),
  node('policy.restock', 'policy'),
]
const EDGES = [
  edge('ctx.sales', 'contains', 'agg.order'),
  edge('ctx.billing', 'contains', 'agg.invoice'),
  edge('agg.order', 'accepts', 'cmd.place'),
  edge('agg.order', 'accepts', 'cmd.cancel'),
  edge('agg.invoice', 'accepts', 'cmd.bill'),
  edge('cmd.place', 'constrainedBy', 'rule.minimum'),
  edge('cmd.cancel', 'constrainedBy', 'rule.window'),
  edge('cmd.cancel', 'constrainedBy', 'rule.refund'),
  edge('cmd.cancel', 'constrainedBy', 'rule.deadline'),
  edge('cmd.place', 'performedBy', 'actor.buyer'),
  edge('cmd.bill', 'performedBy', 'actor.buyer'),
  edge('policy.restock', 'enacts', 'cmd.cancel'),
  edge('cmd.place', 'triggers', 'cmd.bill'),
]
const typeOf = (id: NodeId): NodeTypeId | undefined => NODES.find(n => n.id === id)?.type

describe('readHierarchy', () => {
  it('finds the container and the depth of every type in the chain', () => {
    const hierarchy = readHierarchy(DDD_TYPES)
    expect(hierarchy.containerType).toBe('boundedContext')
    expect(Object.fromEntries(hierarchy.depth)).toEqual({ boundedContext: 0, aggregate: 1, command: 2, rule: 3 })
  })

  it('has no container when no type declares one', () => {
    expect(readHierarchy([type('note'), type('tag')]).containerType).toBeNull()
  })

  it('leaves a looping chain out of the hierarchy', () => {
    const hierarchy = readHierarchy([
      type('area', { container: true }),
      type('a', { expandedUnder: 'b' as NodeTypeId }),
      type('b', { expandedUnder: 'a' as NodeTypeId }),
    ])
    expect(hierarchy.depth.has('a' as NodeTypeId)).toBe(false)
  })
})

describe('indexRegions', () => {
  const index = indexRegions(NODES, EDGES, readHierarchy(DDD_TYPES))

  it('places every chain member in its region under its parent', () => {
    expect(index.regionOf.get('rule.refund' as NodeId)).toBe('ctx.sales')
    expect(index.parentOf.get('rule.refund' as NodeId)).toBe('cmd.cancel')
    expect(index.regionOf.get('cmd.bill' as NodeId)).toBe('ctx.billing')
  })

  it('places a node outside the chain only when its neighbours agree', () => {
    expect(index.regionOf.get('policy.restock' as NodeId)).toBe('ctx.sales')
    expect(index.regionOf.has('actor.buyer' as NodeId)).toBe(false)
  })

  it('lists each region\'s members', () => {
    expect(index.members.get('ctx.billing' as NodeId)).toEqual(['ctx.billing', 'agg.invoice', 'cmd.bill'])
  })

  it('walks ancestors nearest first', () => {
    expect(ancestorsOf(index, 'rule.window' as NodeId)).toEqual(['cmd.cancel', 'agg.order', 'ctx.sales'])
  })
})

describe('regionLinks', () => {
  it('counts edges between regions and skips unplaced nodes', () => {
    const index = indexRegions(NODES, EDGES, readHierarchy(DDD_TYPES))
    expect(regionLinks(index, EDGES)).toEqual([{ a: 'ctx.billing', b: 'ctx.sales', weight: 1 }])
  })
})

describe('foldRegion', () => {
  const index = indexRegions(NODES, EDGES, readHierarchy(DDD_TYPES))
  const base = { typeOf, hiddenTypes: new Set<NodeTypeId>(), expanded: new Set<NodeId>(), budget: 32 }

  it('folds the deepest level first and stops once under budget', () => {
    const folded = foldRegion(index, 'ctx.sales' as NodeId, base)
    expect(folded.stacks.map(stack => stack.parent)).toEqual(['cmd.cancel'])
    expect(folded.visible).not.toContain('rule.window')
    expect(folded.visible).toContain('policy.restock')
  })

  it('climbs a level when still over budget, but never folds the region\'s first level', () => {
    const folded = foldRegion(index, 'ctx.sales' as NodeId, { ...base, budget: 3 })
    expect(folded.stacks).toEqual([{ id: 'stack:agg.order', parent: 'agg.order', children: ['cmd.place', 'cmd.cancel'], hidden: ['cmd.place', 'cmd.cancel', 'rule.minimum', 'rule.window', 'rule.refund', 'rule.deadline'] }])
    expect(folded.visible).toEqual(['ctx.sales', 'agg.order', 'policy.restock'])
  })

  it('keeps an expanded node\'s children on show', () => {
    const folded = foldRegion(index, 'ctx.sales' as NodeId, { ...base, budget: 3, expanded: new Set(['agg.order', 'cmd.cancel'] as NodeId[]) })
    expect(folded.visible).toEqual(expect.arrayContaining(['cmd.place', 'cmd.cancel', 'rule.window', 'rule.refund']))
    expect(folded.stacks).toEqual([])
  })

  it('draws a group of fewer than three directly rather than folding it', () => {
    const folded = foldRegion(index, 'ctx.sales' as NodeId, base)
    expect(folded.stacks.every(stack => stack.hidden.length >= 3)).toBe(true)
    expect(folded.visible).toContain('rule.minimum')
  })

  it('leaves hidden types out entirely', () => {
    const folded = foldRegion(index, 'ctx.sales' as NodeId, { ...base, hiddenTypes: new Set(['rule'] as NodeTypeId[]) })
    expect(folded.stacks).toEqual([])
    expect(folded.visible).not.toContain('rule.minimum')
  })
})
