import type {
  EdgeId,
  GraphNodeCreate,
  GraphOperation,
  NodeId,
  NodeStatus,
  NodeTypeId,
  Proposal as ProposalData,
  ProposalId,
  SkillId,
  UserId,
  WorkspaceId,
} from '@braidhq/schema'
import { T0 } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { ConflictError, Proposal } from '../../../src/index.js'

const userId = 'u-1' as UserId

function defaultOperations(): GraphOperation[] {
  return [{
    operation: 'addNode',
    payload: {
      type: 'command' as NodeTypeId,
      name: 'voidTask',
      id: 'n-1' as NodeId,
      status: 'draft' as NodeStatus,
    } satisfies GraphNodeCreate,
  }]
}

function proposalData(overrides: Partial<ProposalData> = {}): ProposalData {
  return {
    id: 'p-1' as ProposalId,
    workspaceId: 'w-1' as WorkspaceId,
    status: 'pending',
    operations: defaultOperations(),
    generatedBy: 'extract' as SkillId,
    generatedAt: T0,
    rationale: 'add voidTask',
    owner: 'system',
    ...overrides,
  }
}

describe('Proposal', () => {
  describe('markApplied', () => {
    it('returns a new Proposal in applied status with reviewer + timestamp', () => {
      const applied = new Proposal(proposalData()).markApplied(userId, T0, { operations: [] })
      expect(applied.status).toBe('applied')
      expect(applied.reviewedBy).toBe(userId)
    })

    // An applied proposal says what it wrote, the way a rebased commit does, not what was first filed.
    it('records the operations it landed and the commit it landed on', () => {
      const landed = { operations: [{ operation: 'removeNode' as const, nodeId: 'n-1' as never }], baseCommit: 'b'.repeat(40) as never }
      const applied = new Proposal(proposalData({ baseCommit: 'a'.repeat(40) as never })).markApplied(userId, T0, landed)
      expect(applied.operations).toEqual(landed.operations)
      expect(applied.baseCommit).toBe(landed.baseCommit)
    })

    it('throws ConflictError when proposal is not pending', () => {
      const proposal = new Proposal(proposalData({ status: 'applied' }))
      expect(() => proposal.markApplied(userId, T0, { operations: [] })).toThrow(ConflictError)
    })
  })

  describe('markRejected', () => {
    it('returns a new Proposal in rejected status', () => {
      const rejected = new Proposal(proposalData()).markRejected(userId, T0)
      expect(rejected.status).toBe('rejected')
    })

    it('throws ConflictError when proposal is not pending', () => {
      const proposal = new Proposal(proposalData({ status: 'rejected' }))
      expect(() => proposal.markRejected(userId, T0)).toThrow(ConflictError)
    })
  })

  describe('markSuperseded', () => {
    it('returns a new Proposal naming its replacement, with no reviewer', () => {
      const superseded = new Proposal(proposalData()).markSuperseded('p-newer' as ProposalId)
      expect(superseded.status).toBe('superseded')
      expect(superseded.supersededBy).toBe('p-newer')
      expect(superseded.reviewedBy).toBeUndefined()
    })

    it('throws ConflictError when proposal is not pending', () => {
      const proposal = new Proposal(proposalData({ status: 'applied' }))
      expect(() => proposal.markSuperseded('p-newer' as ProposalId)).toThrow(ConflictError)
    })
  })

  describe('toSummary', () => {
    it('counts the nodes and edges each kind of change touches, with bulk operations counted per entry, and leaves the operations out', () => {
      const node = (id: string): GraphNodeCreate => ({ type: 'command' as NodeTypeId, name: id, id: id as NodeId, status: 'draft' as NodeStatus })
      const proposal = new Proposal(proposalData({
        operations: [
          { operation: 'addNode', payload: node('n-1') },
          { operation: 'addNodes', payloads: [node('n-2'), node('n-3')] },
          { operation: 'removeEdges', edgeIds: ['e-1' as EdgeId, 'e-2' as EdgeId] },
          { operation: 'updateNode', nodeId: 'n-9' as NodeId, patch: { name: 'renamed' } },
        ],
      }))

      const summary = proposal.toSummary()

      expect(summary.changeCounts).toEqual({ addNode: 3, updateNode: 1, removeNode: 0, addEdge: 0, updateEdge: 0, removeEdge: 2 })
      expect(summary).not.toHaveProperty('operations')
      expect(summary).toMatchObject({ id: 'p-1', status: 'pending', rationale: 'add voidTask' })
    })
  })
})
