import type { SkillRunId, UserId } from '@braidhq/schema'
import { ExternalReference, ProposalChange, ProposalId, WorkspaceId } from '@braidhq/schema'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { ValidationError } from '../../../src/domain/errors.js'
import { ProposalDraft } from '../../../src/domain/hitl/ProposalDraft.js'
import { Model } from '../../../src/domain/model/Model.js'

const runId = 'run-1' as SkillRunId

/** Parsed rather than cast, so the fixture carries the same brands a request body would. */
function change(raw: unknown): ProposalChange {
  return ProposalChange.parse(raw)
}

function openDraft(): ProposalDraft {
  return ProposalDraft.open({
    id: ProposalId.parse('proposal-1'),
    workspaceId: WorkspaceId.parse('w-1'),
    owner: { runId },
    fields: { rationale: 'Adds the ordering subsystem.' },
  })
}

const addOrder = change({ operation: 'addNode', payload: { id: 'n-order', type: 'aggregate', name: 'Order' } })
const addLine = change({ operation: 'addNode', payload: { id: 'n-line', type: 'entity', name: 'OrderLine' } })

describe('ProposalDraft', () => {
  it('keys each change by the node or edge it targets', () => {
    const { draft, keys } = openDraft().put([
      addOrder,
      change({ operation: 'removeEdge', edgeId: 'e-old' }),
    ])
    expect(keys).toEqual(['node:n-order', 'edge:e-old'])
    expect(draft.changeCount).toBe(2)
  })

  it('replaces the change already held for the same target', () => {
    const first = openDraft().put([addOrder]).draft
    const renamed = change({ operation: 'addNode', payload: { id: 'n-order', type: 'aggregate', name: 'PurchaseOrder' } })
    const { draft } = first.put([renamed])
    expect(draft.changeCount).toBe(1)
    expect(draft.toOperations()).toEqual([renamed])
  })

  it('assigns an id to a node or edge sent without one, and reports it as the key', () => {
    const { draft, keys } = openDraft().put([
      change({ operation: 'addNode', payload: { type: 'aggregate', name: 'Order' } }),
      change({ operation: 'addEdge', payload: { type: 'contains', fromNodeId: 'n-a', toNodeId: 'n-b' } }),
    ])
    expect(keys[0]).toMatch(/^node:.+/)
    expect(keys[1]).toMatch(/^edge:.+/)
    const [node, edge] = draft.toOperations()
    expect(node).toMatchObject({ operation: 'addNode', payload: { id: keys[0]!.slice('node:'.length) } })
    expect(edge).toMatchObject({ operation: 'addEdge', payload: { id: keys[1]!.slice('edge:'.length) } })
  })

  it('leaves the draft it was called on unchanged', () => {
    const empty = openDraft()
    empty.put([addOrder])
    expect(empty.changeCount).toBe(0)
  })

  it('drops changes by key', () => {
    const { draft } = openDraft().put([addOrder, addLine])
    expect(draft.drop(['node:n-order']).toOperations()).toEqual([addLine])
  })

  it('refuses to drop a key it does not hold', () => {
    const { draft } = openDraft().put([addOrder])
    expect(() => draft.drop(['node:n-missing'])).toThrow(ValidationError)
  })

  it('orders its operations so a removal and an addition apply in one preview', () => {
    const snapshot = {
      nodes: [makeNode('n-old'), makeNode('n-keep')],
      edges: [makeEdge('e-old', 'n-old', 'n-keep')],
    }
    const { draft } = openDraft().put([
      change({ operation: 'addEdge', payload: { id: 'e-new', type: 'contains', fromNodeId: 'n-order', toNodeId: 'n-keep' } }),
      change({ operation: 'updateNode', nodeId: 'n-keep', patch: { name: 'Kept' } }),
      addOrder,
      change({ operation: 'removeNode', nodeId: 'n-old' }),
      change({ operation: 'removeEdge', edgeId: 'e-old' }),
    ])
    const next = Model.preview(snapshot, draft.toOperations())
    expect(next.nodes.map(node => node.id).sort()).toEqual(['n-keep', 'n-order'])
    expect(next.edges.map(edge => edge.id)).toEqual(['e-new'])
  })

  it('changes proposal-level fields and keeps the rest', () => {
    const draft = openDraft().update({ externalReferences: [ExternalReference.parse({ kind: 'spec', url: 'https://example.com/spec' })] })
    expect(draft.toData()).toMatchObject({ rationale: 'Adds the ordering subsystem.', externalReferences: [{ url: 'https://example.com/spec' }] })
  })

  it('belongs only to the owner that opened it', () => {
    const draft = openDraft()
    expect(draft.isOwnedBy({ runId })).toBe(true)
    expect(draft.isOwnedBy({ runId: 'run-2' as SkillRunId })).toBe(false)
    expect(draft.isOwnedBy({ userId: 'run-1' as UserId })).toBe(false)
  })
})
