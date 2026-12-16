import type { GraphOperation, ModelSnapshot, NodeId, NodeStatus, NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { replaceDescriptions, writtenNodes } from '../../../src/domain/style/writtenNodes.js'

const rule = 'rule' as NodeTypeId
const draft = 'draft' as NodeStatus
const snapshot = { nodes: [{ id: 'old' as NodeId, type: 'event' as NodeTypeId }], edges: [] } as unknown as ModelSnapshot
const operations: GraphOperation[] = [
  { operation: 'addNode', payload: { id: 'new' as NodeId, type: rule, name: 'New', description: 'One.', status: draft } },
  { operation: 'updateNode', nodeId: 'old' as NodeId, patch: { description: 'Two.' } },
  { operation: 'updateNodes', updates: [{ nodeId: 'new' as NodeId, patch: { name: 'Renamed' } }] },
  { operation: 'removeNode', nodeId: 'gone' as NodeId },
]

describe('writtenNodes', () => {
  it('keys each written node by its place, typing an update from the graph or from a node the same operations add', () => {
    expect(writtenNodes(operations, snapshot)).toEqual([
      { key: '0', nodeId: 'new', nodeType: 'rule', name: 'New', description: 'One.' },
      { key: '1', nodeId: 'old', nodeType: 'event', description: 'Two.' },
      { key: '2.0', nodeId: 'new', nodeType: 'rule', name: 'Renamed' },
    ])
  })
})

describe('replaceDescriptions', () => {
  it('puts each fixed description in place, and returns every other operation as it was', () => {
    const replaced = replaceDescriptions(operations, new Map([['1', 'Two, fixed.']]))

    expect(replaced[1]).toEqual({ operation: 'updateNode', nodeId: 'old', patch: { description: 'Two, fixed.' } })
    expect(replaced[0]).toBe(operations[0])
    expect(replaced[2]).toBe(operations[2])
    expect(replaced[3]).toBe(operations[3])
  })
})
