import type { CoverageCard, InboxItem, Proposal, SkillRunId, WorkspaceId } from '@braidhq/schema'
import { makeCoverageCard, makeCoverageRun, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { buildItems, focusStep, linkedState, pinFor } from '@/lib/inboxItems'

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

describe('focusStep', () => {
  it('lands once a row for the linked proposal is in the list', () => {
    expect(focusStep('all', 'pending', true)).toBe('land')
    expect(focusStep('proposals', 'pending', true)).toBe('land')
  })

  // A link that arrives on Questions moves to the whole queue only when the proposal still waits there.
  it('moves off the Questions tab for a proposal that still waits', () => {
    expect(focusStep('clarifications', 'pending', false)).toBe('show-all')
  })

  // An applied, rejected, or missing proposal never appears in any tab, so holding the link would pull the reader off Questions on every click.
  it('lets go of a proposal that is decided or missing, on any tab', () => {
    expect(focusStep('clarifications', 'gone', false)).toBe('let-go')
    expect(focusStep('all', 'gone', false)).toBe('let-go')
  })

  it('waits while the proposal is still on its way, or until the pin brings its row in', () => {
    expect(focusStep('clarifications', 'loading', false)).toBe('wait')
    expect(focusStep('all', 'loading', false)).toBe('wait')
    expect(focusStep('all', 'pending', false)).toBe('wait')
  })
})

describe('linkedState', () => {
  it('reads a pending proposal as pending and a decided one as gone', () => {
    expect(linkedState({ data: change('p1'), isError: false, isFetching: false })).toBe('pending')
    expect(linkedState({ data: { ...change('p1'), status: 'applied' }, isError: false, isFetching: false })).toBe('gone')
  })

  it('waits out a retry after an earlier failure rather than letting the link go', () => {
    expect(linkedState({ data: undefined, isError: true, isFetching: true })).toBe('loading')
  })

  it('lets a link go once its fetch failed and nothing is fetching', () => {
    expect(linkedState({ data: undefined, isError: true, isFetching: false })).toBe('gone')
  })
})
