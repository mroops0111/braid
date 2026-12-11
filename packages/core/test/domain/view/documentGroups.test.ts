import type { GeneratedView, ViewFormId } from '@braidhq/schema'
import { FIXTURE_FORM, makeGeneratedView } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { documentsFrom, documentsMatching } from '../../../src/index.js'

const OTHER_FORM = 'form-b' as ViewFormId

function view(overrides: Parameters<typeof makeGeneratedView>[0] = {}): GeneratedView {
  return makeGeneratedView({ subject: 'ctx', ...overrides })
}

describe('documentsFrom', () => {
  it('gathers every form of one subject under it', () => {
    const groups = documentsFrom([
      view(),
      view({ form: OTHER_FORM }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.views.map(one => one.form)).toEqual([FIXTURE_FORM, OTHER_FORM])
  })

  it('calls a subject stale when any form of it is', () => {
    const groups = documentsFrom([
      view(),
      view({ form: OTHER_FORM, stale: true }),
    ])
    expect(groups[0]?.stale).toBe(true)
  })

  it('leads with what the reader just wrote', () => {
    const groups = documentsFrom([
      view({ subject: 'old' }),
      view({ subject: 'new', writtenAt: '2026-06-01T00:00:00.000Z' }),
    ])
    expect(groups.map(group => group.subject)).toEqual(['new', 'old'])
  })

  it('answers an empty list where nothing has been written', () => {
    expect(documentsFrom([])).toEqual([])
  })
})

describe('documentsMatching', () => {
  const groups = documentsFrom([view({ subject: 'ctx.orders' }), view({ subject: 'ctx.billing' })])
  const names: Record<string, string> = { 'ctx.orders': 'Ordering', 'ctx.billing': 'Invoices' }

  it('finds a subject by the name the graph gives it, or by its id, ignoring case', () => {
    expect(documentsMatching(groups, subject => names[subject], 'invoice').map(group => group.subject)).toEqual(['ctx.billing'])
    expect(documentsMatching(groups, subject => names[subject], 'CTX.ORD').map(group => group.subject)).toEqual(['ctx.orders'])
  })

  it('keeps every subject for a blank text', () => {
    expect(documentsMatching(groups, () => undefined, ' ')).toHaveLength(2)
  })
})
