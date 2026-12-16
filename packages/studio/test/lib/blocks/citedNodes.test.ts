import type { EmittedBlock } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { citedNodeIds } from '../../../src/lib/blocks/citedNodes'

function emitted(id: string, block: Record<string, unknown>): EmittedBlock {
  return { id, block } as unknown as EmittedBlock
}

describe('citedNodeIds', () => {
  it('collects node references from prose, in the order the answer names them', () => {
    const blocks = [emitted('b1', { call: 'showAnswer', markdown: 'Placing an order checks @node:rule.minimum, then @node:agg.order.' })]
    expect(citedNodeIds(blocks)).toEqual(['rule.minimum', 'agg.order'])
  })

  it('collects the fields that list nodes, and evidence copied off a node', () => {
    const blocks = [
      emitted('b1', { call: 'showTrace', searched: [], read: [], cited: ['cmd.place'], skipped: [] }),
      emitted('b2', { call: 'showSubgraph', nodes: ['agg.order', 'cmd.place'], edges: [{ from: 'agg.order', to: 'cmd.place', label: 'accepts' }] }),
      emitted('b3', { call: 'showEvidence', refs: [{ provenance: 'graph', nodeId: 'rule.window', reference: { sourceId: 'spec', location: { uri: 'a.md' } } }] }),
      emitted('b4', { call: 'showSection', title: 'Orders', level: 1, covers: ['ctx.sales'] }),
    ]
    expect(citedNodeIds(blocks)).toEqual(['cmd.place', 'agg.order', 'rule.window', 'ctx.sales'])
  })

  it('ignores ids that are not node references', () => {
    const blocks = [emitted('b1', { call: 'showAnswer', markdown: 'See @doc:onboarding and the field `nodes` in prose.' })]
    expect(citedNodeIds(blocks)).toEqual([])
  })
})
