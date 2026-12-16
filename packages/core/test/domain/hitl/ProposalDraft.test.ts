import type { SkillRunId, UserId } from '@braidhq/schema'
import type { DraftAuthor } from '../../../src/domain/hitl/ProposalDraft.js'
import { ExternalReference, ProposalChange, ProposalDraftCreate, ProposalId, WorkspaceId } from '@braidhq/schema'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { ValidationError } from '../../../src/domain/errors.js'
import { ProposalDraft } from '../../../src/domain/hitl/ProposalDraft.js'
import { Model } from '../../../src/domain/model/Model.js'

const runId = 'run-1' as SkillRunId
const userId = 'u-1' as UserId
const author: DraftAuthor = { kind: 'run', runId, userId }

/** Parsed rather than cast, so the fixture carries the same brands a request body would. */
function change(raw: unknown): ProposalChange {
  return ProposalChange.parse(raw)
}

function openDraft(by: DraftAuthor = author, fields: unknown = { rationale: 'Adds the ordering subsystem.' }): ProposalDraft {
  return ProposalDraft.open({
    id: ProposalId.parse('proposal-1'),
    workspaceId: WorkspaceId.parse('w-1'),
    author: by,
    fields: ProposalDraftCreate.parse(fields),
  })
}

const addOrder = change({ operation: 'addNode', payload: { id: 'n-order', type: 'aggregate', name: 'Order' } })
const addLine = change({ operation: 'addNode', payload: { id: 'n-line', type: 'entity', name: 'OrderLine' } })

describe('ProposalDraft', () => {
  it('keys each change by the node or edge it targets', () => {
    const { draft, keys } = openDraft().put([addOrder, change({ operation: 'removeEdge', edgeId: 'e-old' })])
    expect(keys).toEqual(['node:n-order', 'edge:e-old'])
    expect(draft.changeCount).toBe(2)
  })

  it('replaces an addition held for the same target, so a node is corrected by sending it again', () => {
    const renamed = change({ operation: 'addNode', payload: { id: 'n-order', type: 'aggregate', name: 'PurchaseOrder' } })
    const { draft } = openDraft().put([addOrder]).draft.put([renamed])
    expect(draft.toOperations()).toEqual([renamed])
  })

  it('folds a second update into the first, as applying both in turn would', () => {
    const { draft } = openDraft()
      .put([change({ operation: 'updateNode', nodeId: 'n-a', patch: { status: 'deprecated' } })])
      .draft
      .put([change({ operation: 'updateNode', nodeId: 'n-a', patch: { name: 'Renamed' } })])
    expect(draft.toOperations()).toEqual([change({ operation: 'updateNode', nodeId: 'n-a', patch: { status: 'deprecated', name: 'Renamed' } })])
  })

  it('folds an update into the addition it follows', () => {
    const { draft } = openDraft()
      .put([addOrder])
      .draft
      .put([change({ operation: 'updateNode', nodeId: 'n-order', patch: { name: 'PurchaseOrder' } })])
    expect(draft.toOperations()).toEqual([change({ operation: 'addNode', payload: { id: 'n-order', type: 'aggregate', name: 'PurchaseOrder' } })])
  })

  it('refuses to update what the draft removes', () => {
    const { draft } = openDraft().put([change({ operation: 'removeNode', nodeId: 'n-a' })])
    expect(() => draft.put([change({ operation: 'updateNode', nodeId: 'n-a', patch: { name: 'x' } })])).toThrow(ValidationError)
  })

  it('refuses one call that changes the same target twice, since only one change per target is held', () => {
    expect(() => openDraft().put([addOrder, change({ operation: 'updateNode', nodeId: 'n-order', patch: { name: 'x' } })]))
      .toThrow(/more than once/)
  })

  it('leaves the draft it was called on unchanged', () => {
    const empty = openDraft()
    empty.put([addOrder])
    expect(empty.changeCount).toBe(0)
  })

  it('drops changes by key, and refuses a key it does not hold', () => {
    const { draft } = openDraft().put([addOrder, addLine])
    expect(draft.drop(['node:n-order']).toOperations()).toEqual([addLine])
    expect(() => draft.drop(['node:n-missing'])).toThrow(ValidationError)
  })

  it('orders its operations so additions, edge changes and removals apply in one preview', () => {
    const snapshot = {
      nodes: [makeNode('n-old'), makeNode('n-keep'), makeNode('n-x')],
      edges: [makeEdge('e-old', 'n-old', 'n-keep'), makeEdge('e-moved', 'n-keep', 'n-x')],
    }
    const { draft } = openDraft().put([
      change({ operation: 'addEdge', payload: { id: 'e-new', type: 'contains', fromNodeId: 'n-order', toNodeId: 'n-keep' } }),
      change({ operation: 'removeNode', nodeId: 'n-x' }),
      change({ operation: 'updateEdge', edgeId: 'e-moved', patch: { toNodeId: 'n-order' } }),
      change({ operation: 'updateNode', nodeId: 'n-keep', patch: { name: 'Kept' } }),
      addOrder,
      change({ operation: 'removeNode', nodeId: 'n-old' }),
      change({ operation: 'removeEdge', edgeId: 'e-old' }),
    ])
    const next = Model.preview(snapshot, draft.toOperations())
    expect(next.nodes.map(node => node.id).sort()).toEqual(['n-keep', 'n-order'])
    expect(next.edges.map(edge => edge.id).sort()).toEqual(['e-moved', 'e-new'])
  })

  it('names an edge it adds that ends at a node it removes, which removing the node would silently take away', () => {
    const { draft } = openDraft().put([
      change({ operation: 'removeNode', nodeId: 'n-x' }),
      change({ operation: 'addEdge', payload: { id: 'e-1', type: 'contains', fromNodeId: 'n-a', toNodeId: 'n-x' } }),
    ])
    expect(draft.integrityIssues({ nodes: [], edges: [] })).toEqual([expect.objectContaining({ code: 'draft.edge-to-removed-node', edgeId: 'e-1' })])
  })

  // The update leaves its ends as they are, so the end it keeps is the one the graph holds.
  it('names an edge it updates in place when the draft removes a node the edge already ends at', () => {
    const snapshot = { nodes: [makeNode('n-a'), makeNode('n-b')], edges: [makeEdge('e-1', 'n-a', 'n-b')] }
    const { draft } = openDraft().put([
      change({ operation: 'updateEdge', edgeId: 'e-1', patch: { type: 'dependsOn' } }),
      change({ operation: 'removeNode', nodeId: 'n-a' }),
    ])
    expect(draft.integrityIssues(snapshot)).toEqual([expect.objectContaining({ edgeId: 'e-1', message: expect.stringContaining('"n-a"') })])
  })

  it('lets an edge update move the edge off a node the draft removes', () => {
    const snapshot = { nodes: [makeNode('n-a'), makeNode('n-b'), makeNode('n-c')], edges: [makeEdge('e-1', 'n-a', 'n-b')] }
    const { draft } = openDraft().put([
      change({ operation: 'updateEdge', edgeId: 'e-1', patch: { fromNodeId: 'n-c' } }),
      change({ operation: 'removeNode', nodeId: 'n-a' }),
    ])
    expect(draft.integrityIssues(snapshot)).toEqual([])
  })

  it('changes proposal-level fields and keeps the rest', () => {
    const draft = openDraft().update({ externalReferences: [ExternalReference.parse({ kind: 'spec', url: 'https://example.com/spec' })] })
    expect(draft.toData()).toMatchObject({ rationale: 'Adds the ordering subsystem.', externalReferences: [{ url: 'https://example.com/spec' }] })
  })

  it('files under its own id, by its run, for the person the run acts for', () => {
    const submission = openDraft().put([addOrder]).draft.toSubmission()
    expect(submission).toMatchObject({ id: 'proposal-1', skillRunId: runId, submitterId: userId, operations: [addOrder] })
  })

  it('has nothing to file while it holds no changes', () => {
    expect(() => openDraft().toSubmission()).toThrow(ValidationError)
  })

  it('makes a person with no run name the skill the draft stands for', () => {
    const person: DraftAuthor = { kind: 'person', userId }
    expect(() => openDraft(person)).toThrow(/generatedBy/)
    const named = openDraft(person, { rationale: 'By hand.', generatedBy: 'ddd:extract' }).put([addOrder]).draft
    expect(named.toSubmission()).toMatchObject({ generatedBy: 'ddd:extract', submitterId: userId })
    expect(named.toSubmission()).not.toHaveProperty('skillRunId')
  })

  it('belongs only to the run that opened it, or the person when no run did', () => {
    const draft = openDraft()
    expect(draft.isOwnedBy({ kind: 'run', runId, userId: 'u-2' as UserId })).toBe(true)
    expect(draft.isOwnedBy({ kind: 'run', runId: 'run-2' as SkillRunId, userId })).toBe(false)
    expect(draft.isOwnedBy({ kind: 'person', userId })).toBe(false)
  })
})
