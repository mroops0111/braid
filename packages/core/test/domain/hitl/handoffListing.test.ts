import type { SkillRunId, UserId, WorkspaceId } from '@braidhq/schema'
import { makeClarification, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { Clarification, narrowAndOrderHandoffs } from '../../../src/index.js'

const WORKSPACE = 'w-1' as WorkspaceId

// Real entities rather than plain records, so a getter the listing reads cannot go missing on one kind of handoff.
function owned(clarification: Clarification, owner: string): Clarification {
  return new Clarification({ ...clarification.toData(), owner: owner as UserId })
}

describe('narrowAndOrderHandoffs', () => {
  it('orders clarifications newest first by when they were asked', () => {
    const listed = narrowAndOrderHandoffs([
      makeClarification(WORKSPACE, { id: 'ct-old', generatedAt: '2026-01-01T00:00:00.000Z' }),
      makeClarification(WORKSPACE, { id: 'ct-new', generatedAt: '2026-02-01T00:00:00.000Z' }),
    ])
    expect(listed.map(clarification => clarification.id)).toEqual(['ct-new', 'ct-old'])
  })

  it('orders proposals newest first by when they were filed', () => {
    const listed = narrowAndOrderHandoffs([
      makeProposal(WORKSPACE, { id: 'p-old', generatedAt: '2026-01-01T00:00:00.000Z' }),
      makeProposal(WORKSPACE, { id: 'p-new', generatedAt: '2026-02-01T00:00:00.000Z' }),
    ])
    expect(listed.map(proposal => proposal.id)).toEqual(['p-new', 'p-old'])
  })

  // Nothing says when such a record was made, so it cannot claim to be recent.
  it('sorts a clarification with no generatedAt last', () => {
    const listed = narrowAndOrderHandoffs([
      makeClarification(WORKSPACE, { id: 'ct-undated' }),
      makeClarification(WORKSPACE, { id: 'ct-dated', generatedAt: '2026-01-01T00:00:00.000Z' }),
    ])
    expect(listed.map(clarification => clarification.id)).toEqual(['ct-dated', 'ct-undated'])
  })

  it('keeps only the run a filter names', () => {
    const listed = narrowAndOrderHandoffs([
      makeProposal(WORKSPACE, { id: 'p-1', skillRunId: 'r-1' }),
      makeProposal(WORKSPACE, { id: 'p-2', skillRunId: 'r-2' }),
    ], { workspaceId: WORKSPACE, skillRunId: 'r-1' as SkillRunId })
    expect(listed.map(proposal => proposal.id)).toEqual(['p-1'])
  })

  it('narrows to what the viewer may see', () => {
    const listed = narrowAndOrderHandoffs([
      owned(makeClarification(WORKSPACE, { id: 'ct-mine' }), 'u-1'),
      owned(makeClarification(WORKSPACE, { id: 'ct-theirs' }), 'u-2'),
    ], { workspaceId: WORKSPACE, viewerId: 'u-1' as UserId })
    expect(listed.map(clarification => clarification.id)).toEqual(['ct-mine'])
  })

  it('narrows nothing without a viewer', () => {
    const listed = narrowAndOrderHandoffs([
      owned(makeClarification(WORKSPACE, { id: 'ct-1', generatedAt: '2026-02-01T00:00:00.000Z' }), 'u-1'),
      owned(makeClarification(WORKSPACE, { id: 'ct-2', generatedAt: '2026-01-01T00:00:00.000Z' }), 'u-2'),
    ], { workspaceId: WORKSPACE })
    expect(listed.map(clarification => clarification.id)).toEqual(['ct-1', 'ct-2'])
  })
})
