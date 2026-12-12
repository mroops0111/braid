import type { CoverageCard, InboxItem, Proposal, SkillRunId, WorkspaceId } from '@braidhq/schema'
import { makeCoverageCard, makeCoverageRun, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { buildItems, pinFor } from '@/lib/inboxItems'

const WORKSPACE = 'w-1' as WorkspaceId

// Spread over a complete record, rather than assembled from the few fields the list happens to read,
// so the starting point is always a valid one.
function change(id: string): Proposal {
  return makeProposal(WORKSPACE, { id, rationale: id }).toData()
}

function queued(id: string): InboxItem {
  const record = change(id)
  return { kind: 'proposal', id: record.id, at: record.generatedAt, record }
}

function inFlight(runId: string): CoverageCard {
  return makeCoverageCard({
    state: 'running',
    lastRun: makeCoverageRun({ runId: runId as SkillRunId }),
  })
}

describe('buildItems', () => {
  // In flight first, because it is most likely to need somebody next, then the queue in the order the server pages it.
  it('leads with what is in flight, then keeps the queue in its own order', () => {
    const items = buildItems({ queue: [queued('p-new'), queued('p-old')], running: [inFlight('r-9')] })
    expect(items.map(item => item.id)).toEqual(['r-9', 'p-new', 'p-old'])
  })

  it('pins a linked proposal that no loaded page holds yet', () => {
    const items = buildItems({ queue: [queued('p-1')], running: [], focused: change('p-far') })
    expect(items.map(item => item.id)).toEqual(['p-far', 'p-1'])
  })

  it('does not pin a linked proposal twice once its page has loaded', () => {
    const items = buildItems({ queue: [queued('p-1')], running: [], focused: change('p-1') })
    expect(items.map(item => item.id)).toEqual(['p-1'])
  })
})

describe('pinFor', () => {
  // The Questions tab lists clarifications only, so a pinned proposal there would lead it and outnumber the tab's count.
  it('pins nothing in the Questions tab', () => {
    expect(pinFor('clarifications', change('p-far'))).toBeUndefined()
  })

  it('pins the linked proposal in the whole queue and the proposals tab', () => {
    expect(pinFor('all', change('p-far'))?.id).toBe('p-far')
    expect(pinFor('proposals', change('p-far'))?.id).toBe('p-far')
  })
})
