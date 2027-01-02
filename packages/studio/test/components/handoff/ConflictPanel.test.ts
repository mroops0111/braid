import type { ProposalConflict } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { conflictId, resolutionsFor } from '../../../src/components/handoff/ConflictPanel'

const name: ProposalConflict = { key: 'node:ctx.chat', field: 'name', current: 'Chat', proposed: 'Conversation' }
const description: ProposalConflict = { key: 'node:ctx.chat', field: 'description', current: 'Old.', proposed: 'New.' }

describe('resolutionsFor', () => {
  it('turns each picked conflict into what apply takes, and leaves an unpicked one out', () => {
    const choices = new Map([[conflictId(name), 'proposed' as const]])
    expect(resolutionsFor([name, description], choices, [])).toEqual([{ key: 'node:ctx.chat', field: 'name', take: 'proposed' }])
  })

  // A suggestion can be picked only once a run has written it, so a pick made before that settles nothing.
  it('counts a picked suggestion only once it exists', () => {
    const choices = new Map([[conflictId(description), 'suggested' as const]])
    expect(resolutionsFor([description], choices, [])).toEqual([])
    expect(resolutionsFor([description], choices, [{ key: 'node:ctx.chat', field: 'description' }])).toEqual([{ key: 'node:ctx.chat', field: 'description', take: 'suggested' }])
  })
})
