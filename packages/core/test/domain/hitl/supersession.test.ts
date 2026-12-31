import type { ProposalId, SourceId, SourceUnit, SourceUnitSha, UserId, WorkspaceId } from '@braidhq/schema'
import { makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { proposalsSupersededBy } from '../../../src/index.js'

const ws = 'ws-1' as WorkspaceId
function unit(path: string, sha = 'a'): SourceUnit {
  return {
    sourceId: 'docs' as SourceId,
    path,
    sha: sha.repeat(64) as SourceUnitSha,
  }
}

const newer = makeProposal(ws, { id: 'p-new', skillRunId: 'run-2', sourceUnits: [unit('a.md', 'b')] })
const ids = (found: readonly { id: ProposalId }[]): string[] => found.map(proposal => proposal.id)

describe('proposalsSupersededBy', () => {
  it('names a pending proposal a run filed from the same unit', () => {
    const older = makeProposal(ws, { id: 'p-old', skillRunId: 'run-1', sourceUnits: [unit('a.md')] })
    expect(ids(proposalsSupersededBy(newer, [older]))).toEqual(['p-old'])
  })

  it('leaves a proposal from another unit, or from another source with the same path', () => {
    const otherPath = makeProposal(ws, { id: 'p-1', skillRunId: 'run-1', sourceUnits: [unit('b.md')] })
    const otherSource = makeProposal(ws, {
      id: 'p-2',
      skillRunId: 'run-1',
      sourceUnits: [{ ...unit('a.md'), sourceId: 'code' as SourceId }],
    })
    expect(proposalsSupersededBy(newer, [otherPath, otherSource])).toEqual([])
  })

  // A proposal drawn from several units carries work the newer one may not repeat.
  it('leaves a proposal drawn from several units, and never supersedes from one', () => {
    const merged = makeProposal(ws, { id: 'p-1', skillRunId: 'run-1', sourceUnits: [unit('a.md'), unit('b.md')] })
    expect(proposalsSupersededBy(newer, [merged])).toEqual([])
    const mergedNewer = makeProposal(ws, { id: 'p-2', skillRunId: 'run-3', sourceUnits: [unit('a.md'), unit('b.md')] })
    const single = makeProposal(ws, { id: 'p-3', skillRunId: 'run-1', sourceUnits: [unit('a.md')] })
    expect(proposalsSupersededBy(mergedNewer, [single])).toEqual([])
  })

  it('leaves what a person filed, what another skill filed, and what is no longer pending', () => {
    const human = makeProposal(ws, { id: 'p-1', sourceUnits: [unit('a.md')] })
    const otherSkill = makeProposal(ws, { id: 'p-2', skillRunId: 'run-1', generatedBy: 'derive', sourceUnits: [unit('a.md')] })
    const applied = makeProposal(ws, { id: 'p-3', skillRunId: 'run-1', status: 'applied', sourceUnits: [unit('a.md')] })
    expect(proposalsSupersededBy(newer, [human, otherSkill, applied])).toEqual([])
  })

  // An owner cannot see another's proposal, so theirs would leave the queue with nothing to follow.
  it('leaves a proposal another owner\'s run filed', () => {
    const theirs = makeProposal(ws, { id: 'p-1', skillRunId: 'run-1', owner: 'u-other' as UserId, sourceUnits: [unit('a.md')] })
    expect(proposalsSupersededBy(newer, [theirs])).toEqual([])
  })

  // Applying it is what closes a question a person answered, so dropping it would leave the answer hanging.
  it('leaves a proposal that resolves a clarification', () => {
    const resolving = makeProposal(ws, { id: 'p-1', skillRunId: 'run-1', clarificationId: 'c-1', sourceUnits: [unit('a.md')] })
    expect(proposalsSupersededBy(newer, [resolving])).toEqual([])
  })

  it('never names the newer proposal itself, nor anything when a person filed the newer one', () => {
    expect(proposalsSupersededBy(newer, [newer])).toEqual([])
    const humanNewer = makeProposal(ws, { id: 'p-h', sourceUnits: [unit('a.md', 'b')] })
    const older = makeProposal(ws, { id: 'p-old', skillRunId: 'run-1', sourceUnits: [unit('a.md')] })
    expect(proposalsSupersededBy(humanNewer, [older])).toEqual([])
  })
})
