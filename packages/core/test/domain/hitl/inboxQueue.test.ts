import type { Clarification, Proposal, WorkspaceId } from '@braidhq/schema'
import { makeClarification, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { countInbox, inboxKindOf, queueInbox } from '../../../src/index.js'

const WORKSPACE = 'w-1' as WorkspaceId

// Built through the schema's own factories rather than cast into shape,
// so a field the grouping starts to read cannot go missing here.
function asked(id: string, options: { runId?: string, resumes?: boolean } = {}): Clarification {
  return makeClarification(WORKSPACE, {
    id,
    ...(options.runId ? { skillRunId: options.runId } : {}),
    answerMode: options.resumes ? 'resumes' : 'standing',
  }).toData()
}

function change(id: string, at: string): Proposal {
  return makeProposal(WORKSPACE, { id, generatedAt: at }).toData()
}

describe('queueInbox', () => {
  // One run is one interrupt, so its questions share an item and are answered together.
  // Splitting them would invite resuming on the first.
  it('gathers a parked run into one item, however many questions it holds', () => {
    const items = queueInbox({
      pending: [asked('ct-1', { runId: 'r-1', resumes: true }), asked('ct-2', { runId: 'r-1', resumes: true })],
      proposals: [],
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'parked', id: 'r-1' })
  })

  it('keeps two parked runs apart', () => {
    const items = queueInbox({
      pending: [asked('ct-1', { runId: 'r-1', resumes: true }), asked('ct-2', { runId: 'r-2', resumes: true })],
      proposals: [],
    })
    expect(items.map(item => item.id)).toEqual(['r-1', 'r-2'])
  })

  // Nothing waits on a standing question, so nothing groups it either.
  it('gives every standing question an item of its own', () => {
    const items = queueInbox({ pending: [asked('ct-1', { runId: 'r-1' }), asked('ct-2', { runId: 'r-1' })], proposals: [] })
    expect(items.map(item => item.kind)).toEqual(['question', 'question'])
  })

  it('treats a question no run raised as standing', () => {
    const items = queueInbox({ pending: [asked('ct-1')], proposals: [] })
    expect(items[0]).toMatchObject({ kind: 'question', id: 'ct-1' })
  })

  it('orders what waits on an answer before changes, and changes newest first', () => {
    const items = queueInbox({
      pending: [asked('ct-1', { runId: 'r-1', resumes: true }), asked('ct-2')],
      proposals: [change('p-old', '2026-01-01T00:00:00.000Z'), change('p-new', '2026-02-01T00:00:00.000Z')],
    })
    expect(items.map(item => item.id)).toEqual(['r-1', 'ct-2', 'p-new', 'p-old'])
  })
})

describe('inboxKindOf', () => {
  // A parked run waits on questions, so it is filed with them rather than as a kind of its own.
  it('files a parked run and a standing question under clarifications, and a proposal under proposals', () => {
    const items = queueInbox({
      pending: [asked('ct-1', { runId: 'r-1', resumes: true }), asked('ct-2')],
      proposals: [change('p-1', '2026-01-01T00:00:00.000Z')],
    })
    expect(items.map(inboxKindOf)).toEqual(['clarifications', 'clarifications', 'proposals'])
  })
})

describe('countInbox', () => {
  it('counts a parked run once, however many questions it holds', () => {
    const queue = queueInbox({
      pending: [asked('ct-1', { runId: 'r-1', resumes: true }), asked('ct-2', { runId: 'r-1', resumes: true }), asked('ct-3')],
      proposals: [change('p-1', '2026-01-01T00:00:00.000Z'), change('p-2', '2026-02-01T00:00:00.000Z')],
    })
    expect(countInbox(queue)).toEqual({ clarifications: 2, proposals: 2 })
  })

  it('counts nothing in an empty queue', () => {
    expect(countInbox([])).toEqual({ clarifications: 0, proposals: 0 })
  })
})
