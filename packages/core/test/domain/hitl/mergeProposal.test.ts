import type { GraphOperation, ModelSnapshot, NodeId, ProposalMergeSuggestion, SourceId, SourceReference, Timestamp } from '@braidhq/schema'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { mergeProposal } from '../../../src/index.js'

function ref(uri: string): SourceReference {
  return { sourceId: 'docs' as SourceId, location: { uri } }
}

function graph(nodes: ModelSnapshot['nodes'], edges: ModelSnapshot['edges'] = []): ModelSnapshot {
  return { nodes, edges }
}

const EMPTY = graph([])
const chat = makeNode('ctx.chat', { type: 'boundedContext' as never, name: 'Chat', description: 'Questions asked in conversation.', metadata: { sourceReferences: [ref('answers.md')] } })

function addChat(overrides: Record<string, unknown> = {}): GraphOperation {
  return {
    operation: 'addNode',
    payload: { id: chat.id, type: chat.type, name: 'Chat', status: 'draft', description: 'Questions asked in conversation.', metadata: { sourceReferences: [ref('threads.md')] }, ...overrides },
  }
}

describe('mergeProposal', () => {
  it('applies a change the graph has not moved under as written', () => {
    const operations: GraphOperation[] = [addChat(), { operation: 'addEdge', payload: { id: 'e1' as never, type: 'contains' as never, fromNodeId: chat.id, toNodeId: chat.id } }]
    const merged = mergeProposal({ base: EMPTY, current: EMPTY, operations })
    expect(merged.operations).toEqual(operations)
    expect(merged.outcomes.map(item => item.outcome)).toEqual(['clean', 'clean'])
    expect(merged.conflicts).toEqual([])
  })

  describe('an added node the graph already holds', () => {
    // Two documents read apart both name the same context, and whichever applies second still applies.
    it('folds in as an update that joins the evidence', () => {
      const merged = mergeProposal({ base: EMPTY, current: graph([chat]), operations: [addChat()] })
      expect(merged.operations).toEqual([{
        operation: 'updateNode',
        nodeId: chat.id,
        patch: { metadata: { sourceReferences: [ref('answers.md'), ref('threads.md')] } },
      }])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'merged' }])
    })

    it('drops out when it says nothing the graph lacks', () => {
      const same = addChat({ metadata: { sourceReferences: [ref('answers.md')] } })
      const merged = mergeProposal({ base: EMPTY, current: graph([chat]), operations: [same] })
      expect(merged.operations).toEqual([])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'converged' }])
    })

    it('raises each field it writes differently as a conflict, and keeps the graph\'s value until settled', () => {
      const merged = mergeProposal({ base: EMPTY, current: graph([chat]), operations: [addChat({ description: 'Threads of questions.' })] })
      expect(merged.conflicts).toEqual([{ key: 'node:ctx.chat', field: 'description', current: 'Questions asked in conversation.', proposed: 'Threads of questions.' }])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'conflict' }])
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { metadata: { sourceReferences: [ref('answers.md'), ref('threads.md')] } } }])
      // Both sides' passages come with it, so whoever weighs the two versions need not read the whole proposal.
      expect(merged.evidence).toEqual([{ key: 'node:ctx.chat', current: [ref('answers.md')], proposed: [ref('threads.md')] }])
    })

    it('fills a field the graph leaves unset', () => {
      const bare = { ...chat, description: undefined }
      const merged = mergeProposal({ base: EMPTY, current: graph([bare]), operations: [addChat({ metadata: undefined })] })
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { description: 'Questions asked in conversation.' } }])
      expect(merged.conflicts).toEqual([])
    })

    it('raises a differing type, and takes no status from the add, which only says where a new node starts', () => {
      const promoted = { ...chat, status: 'completed' as const }
      const merged = mergeProposal({ base: EMPTY, current: graph([promoted]), operations: [addChat({ type: 'aggregate', metadata: undefined })] })
      expect(merged.conflicts.map(conflict => conflict.field)).toEqual(['type'])
    })

    it('keeps a role missing only when neither side covers it', () => {
      const held = makeNode('ctx.chat', { metadata: { sourceReferences: [], missingRoles: ['code' as never] } })
      const merged = mergeProposal({ base: EMPTY, current: graph([held]), operations: [{ operation: 'addNode', payload: { id: held.id, type: held.type, name: held.name, status: 'draft', metadata: { sourceReferences: [ref('a.ts')], missingRoles: ['intent' as never] } } }] })
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: held.id, patch: { metadata: { sourceReferences: [ref('a.ts')] } } }])
    })
  })

  describe('settling a conflict', () => {
    const operations = [addChat({ description: 'Threads of questions.' })]
    const current = graph([chat])

    it('takes the proposal\'s value', () => {
      const merged = mergeProposal({ base: EMPTY, current, operations, resolutions: [{ key: 'node:ctx.chat', field: 'description', take: 'proposed' }] })
      expect(merged.conflicts).toEqual([])
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { description: 'Threads of questions.', metadata: { sourceReferences: [ref('answers.md'), ref('threads.md')] } } }])
    })

    it('keeps the graph\'s value', () => {
      const merged = mergeProposal({ base: EMPTY, current, operations, resolutions: [{ key: 'node:ctx.chat', field: 'description', take: 'current' }] })
      expect(merged.conflicts).toEqual([])
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { metadata: { sourceReferences: [ref('answers.md'), ref('threads.md')] } } }])
    })

    it('takes the suggestion written for it, and stays open when none was', () => {
      const suggestion: ProposalMergeSuggestion = { key: 'node:ctx.chat', field: 'description', value: 'Both, written as one.', suggestedAt: '2027-01-01T00:00:00.000Z' as Timestamp }
      const resolutions = [{ key: 'node:ctx.chat', field: 'description', take: 'suggested' }] as const
      const taken = mergeProposal({ base: EMPTY, current, operations, resolutions, suggestions: [suggestion] })
      expect(taken.operations[0]).toMatchObject({ patch: { description: 'Both, written as one.' } })
      expect(mergeProposal({ base: EMPTY, current, operations, resolutions }).conflicts).toHaveLength(1)
    })

    it('ignores a resolution for a conflict that is gone', () => {
      const merged = mergeProposal({ base: EMPTY, current: EMPTY, operations, resolutions: [{ key: 'node:ctx.chat', field: 'description', take: 'current' }] })
      expect(merged.operations).toEqual(operations)
    })
  })

  describe('an update', () => {
    const update: GraphOperation = { operation: 'updateNode', nodeId: chat.id, patch: { description: 'Revised.' } }

    it('applies as written when the graph has not moved since its base', () => {
      const merged = mergeProposal({ base: graph([chat]), current: graph([chat]), operations: [update] })
      expect(merged.operations).toEqual([update])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'clean' }])
    })

    it('conflicts with a field the graph changed since', () => {
      const moved = { ...chat, description: 'Changed meanwhile.' }
      const merged = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [update] })
      expect(merged.conflicts).toEqual([{ key: 'node:ctx.chat', field: 'description', current: 'Changed meanwhile.', proposed: 'Revised.' }])
      expect(merged.operations).toEqual([])
    })

    it('leaves a field the graph changed since alone when the update does not touch it', () => {
      const moved = { ...chat, name: 'Conversation' }
      const merged = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [update] })
      expect(merged.operations).toEqual([update])
      expect(merged.conflicts).toEqual([])
    })

    // A writer that sends the whole node repeats fields it never changed, which must not undo someone else's edit.
    it('leaves a field the update repeats from its base to the graph', () => {
      const moved = { ...chat, name: 'Conversation' }
      const repeating: GraphOperation = { operation: 'updateNode', nodeId: chat.id, patch: { name: 'Chat', description: 'Revised.' } }
      const merged = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [repeating] })
      expect(merged.conflicts).toEqual([])
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { description: 'Revised.' } }])
    })

    it('measures a node added after its base against the graph, so it applies as written', () => {
      const drift = { id: 'd-1' as never, description: 'Spec and code disagree.', severity: 'warning' as const, sourceReferences: [ref('a.md'), ref('b.md')], raisedAt: '2027-01-01T00:00:00.000Z' as Timestamp }
      const withDrift: GraphOperation = { operation: 'updateNode', nodeId: chat.id, patch: { description: 'Revised.', metadata: { sourceReferences: [ref('answers.md')], driftIssues: [drift] } } }
      const merged = mergeProposal({ base: EMPTY, current: graph([chat]), operations: [withDrift] })
      expect(merged.operations).toEqual([withDrift])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'clean' }])
    })

    it('keeps evidence the graph added since, and drops only what the update removed', () => {
      const was = { ...chat, metadata: { sourceReferences: [ref('answers.md'), ref('stale.md')] } }
      const moved = { ...chat, metadata: { sourceReferences: [ref('answers.md'), ref('stale.md'), ref('other.md')] } }
      const pruning: GraphOperation = { operation: 'updateNode', nodeId: chat.id, patch: { metadata: { sourceReferences: [ref('answers.md')] } } }
      const merged = mergeProposal({ base: graph([was]), current: graph([moved]), operations: [pruning] })
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { metadata: { sourceReferences: [ref('answers.md'), ref('other.md')] } } }])
    })

    it('drops a field the graph already changed to the same value', () => {
      const moved = { ...chat, description: 'Revised.' }
      const merged = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [update] })
      expect(merged.operations).toEqual([])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'converged' }])
    })

    it('joins evidence when the graph\'s metadata moved since', () => {
      const moved = { ...chat, metadata: { sourceReferences: [ref('answers.md'), ref('other.md')] } }
      const withEvidence: GraphOperation = { operation: 'updateNode', nodeId: chat.id, patch: { metadata: { sourceReferences: [ref('answers.md'), ref('threads.md')] } } }
      const merged = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [withEvidence] })
      expect(merged.operations).toEqual([{ operation: 'updateNode', nodeId: chat.id, patch: { metadata: { sourceReferences: [ref('answers.md'), ref('other.md'), ref('threads.md')] } } }])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'merged' }])
    })

    it('conflicts on presence when its node was removed since, and restores it when the change is taken', () => {
      const merged = mergeProposal({ base: graph([chat]), current: EMPTY, operations: [update] })
      expect(merged.conflicts).toEqual([{ key: 'node:ctx.chat', field: 'presence', current: null, proposed: 'Chat' }])
      const restored = mergeProposal({ base: graph([chat]), current: EMPTY, operations: [update], resolutions: [{ key: 'node:ctx.chat', field: 'presence', take: 'proposed' }] })
      expect(restored.operations).toEqual([{ operation: 'addNode', payload: { ...chat, description: 'Revised.' } }])
      expect(restored.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'merged' }])
      const kept = mergeProposal({ base: graph([chat]), current: EMPTY, operations: [update], resolutions: [{ key: 'node:ctx.chat', field: 'presence', take: 'current' }] })
      expect(kept).toMatchObject({ operations: [], conflicts: [], outcomes: [{ key: 'node:ctx.chat', outcome: 'converged' }] })
    })

    it('is left for validation when its node never existed', () => {
      const merged = mergeProposal({ base: EMPTY, current: EMPTY, operations: [update] })
      expect(merged.operations).toEqual([update])
      expect(merged.conflicts).toEqual([])
    })
  })

  describe('a removal', () => {
    const removal: GraphOperation = { operation: 'removeNode', nodeId: chat.id }

    it('drops out when the node is already gone', () => {
      const merged = mergeProposal({ base: graph([chat]), current: EMPTY, operations: [removal] })
      expect(merged.operations).toEqual([])
      expect(merged.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'converged' }])
    })

    it('conflicts on presence when the node changed since, and removes it when the change is taken', () => {
      const moved = { ...chat, name: 'Conversation' }
      const merged = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [removal] })
      expect(merged.conflicts).toEqual([{ key: 'node:ctx.chat', field: 'presence', current: 'Conversation', proposed: null }])
      const taken = mergeProposal({ base: graph([chat]), current: graph([moved]), operations: [removal], resolutions: [{ key: 'node:ctx.chat', field: 'presence', take: 'proposed' }] })
      expect(taken.operations).toEqual([removal])
    })
  })

  describe('edges', () => {
    const a = makeNode('a')
    const b = makeNode('b')

    it('folds an added edge onto one the graph holds between the same nodes under another id', () => {
      const held = makeEdge('edge.held', 'a', 'b', { metadata: { sourceReferences: [ref('x.md')] } })
      const merged = mergeProposal({
        base: EMPTY,
        current: graph([a, b], [held]),
        operations: [{ operation: 'addEdge', payload: { id: 'edge.new' as never, type: held.type, fromNodeId: 'a' as NodeId, toNodeId: 'b' as NodeId, metadata: { sourceReferences: [ref('y.md')] } } }],
      })
      expect(merged.operations).toEqual([{ operation: 'updateEdge', edgeId: held.id, patch: { metadata: { sourceReferences: [ref('x.md'), ref('y.md')] } } }])
      expect(merged.outcomes).toEqual([{ key: 'edge:edge.new', outcome: 'merged' }])
    })

    // Re-creating an edge under a new id removes the old one, so the new one must not fold onto what is being removed.
    it('keeps an added edge whose twin the same proposal removes', () => {
      const held = makeEdge('edge.old', 'a', 'b')
      const operations: GraphOperation[] = [
        { operation: 'removeEdge', edgeId: held.id },
        { operation: 'addEdge', payload: { id: 'edge.new' as never, type: held.type, fromNodeId: 'a' as NodeId, toNodeId: 'b' as NodeId } },
      ]
      const current = graph([a, b], [held])
      expect(mergeProposal({ base: current, current, operations }).operations).toEqual(operations)
    })

    it('conflicts on presence when an updated edge was removed since, and when a removed one changed since', () => {
      const held = makeEdge('e1', 'a', 'b')
      const update: GraphOperation = { operation: 'updateEdge', edgeId: held.id, patch: { metadata: { sourceReferences: [ref('x.md')] } } }
      const gone = mergeProposal({ base: graph([a, b], [held]), current: graph([a, b]), operations: [update] })
      expect(gone.conflicts).toEqual([{ key: 'edge:e1', field: 'presence', current: null, proposed: 'a contains b' }])
      const restored = mergeProposal({ base: graph([a, b], [held]), current: graph([a, b]), operations: [update], resolutions: [{ key: 'edge:e1', field: 'presence', take: 'proposed' }] })
      expect(restored.operations).toEqual([{ operation: 'addEdge', payload: { ...held, metadata: { sourceReferences: [ref('x.md')] } } }])

      const moved = { ...held, metadata: { sourceReferences: [ref('y.md')] } }
      const removal = mergeProposal({ base: graph([a, b], [held]), current: graph([a, b], [moved]), operations: [{ operation: 'removeEdge', edgeId: held.id }] })
      expect(removal.conflicts).toEqual([{ key: 'edge:e1', field: 'presence', current: 'a contains b', proposed: null }])
    })

    it('conflicts when an edge id the graph holds points elsewhere', () => {
      const held = makeEdge('e1', 'a', 'b')
      const merged = mergeProposal({ base: EMPTY, current: graph([a, b], [held]), operations: [{ operation: 'addEdge', payload: { id: held.id, type: held.type, fromNodeId: 'b' as NodeId, toNodeId: 'a' as NodeId } }] })
      expect(merged.conflicts.map(conflict => conflict.field)).toEqual(['fromNodeId', 'toNodeId'])
    })
  })

  it('splits bulk operations and keeps the apply order', () => {
    const merged = mergeProposal({
      base: EMPTY,
      current: graph([chat]),
      operations: [
        { operation: 'addEdges', payloads: [{ id: 'e1' as never, type: 'contains' as never, fromNodeId: chat.id, toNodeId: 'agg.thread' as NodeId }] },
        { operation: 'addNodes', payloads: [{ id: 'agg.thread' as NodeId, type: 'aggregate' as never, name: 'Thread', status: 'draft' }, { id: chat.id, type: chat.type, name: 'Chat', status: 'draft' }] },
      ],
    })
    expect(merged.operations.map(operation => operation.operation)).toEqual(['addNode', 'addEdge'])
    expect(merged.outcomes).toEqual([
      { key: 'edge:e1', outcome: 'clean' },
      { key: 'node:agg.thread', outcome: 'clean' },
      { key: 'node:ctx.chat', outcome: 'converged' },
    ])
  })
})
