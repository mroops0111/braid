import type { DocumentGroup, GeneratedView, NodeId, ViewKind, ViewKindDescriptor } from '@braidhq/schema'
import { FIXTURE_FORM, FIXTURE_KIND, makeGeneratedView, makeViewForm, makeViewKind } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { formOf, formsOf, shelvesOf } from '@/lib/views'

function view(overrides: Parameters<typeof makeGeneratedView>[0] = {}): GeneratedView {
  return makeGeneratedView({ subject: 'ctx', ...overrides })
}

/** One subject's documents, written in the fixture's single form. */
function group(subject: string): DocumentGroup {
  return { kind: FIXTURE_KIND, subject: subject as NodeId, views: [view({ subject })], stale: false }
}

const KINDS: readonly ViewKindDescriptor[] = [
  makeViewKind({
    subjects: [{ by: 'container' }],
    forms: [makeViewForm({ label: 'Form A' })],
  }),
]

describe('formsOf and formOf', () => {
  it('finds the forms a kind is written in', () => {
    expect(formsOf(KINDS, FIXTURE_KIND).map(form => form.id)).toEqual([FIXTURE_FORM])
    expect(formsOf(KINDS, 'absent' as ViewKind)).toEqual([])
  })

  it('finds the form that wrote one document, and nothing for one nobody ships', () => {
    expect(formOf(KINDS, view())?.label).toBe('Form A')
    expect(formOf(KINDS, view({ form: 'absent' }))).toBeUndefined()
  })
})

describe('shelvesOf', () => {
  const groups = [group('ctx.a'), group('agg.b')]

  it('shelves each document by what kind of thing it is about', () => {
    const shelves = shelvesOf(groups, subject =>
      subject.startsWith('ctx') ? { id: 'boundedContext', label: 'Bounded context' } : { id: 'aggregate', label: 'Aggregate' })
    expect(shelves.map(shelf => shelf.label)).toEqual(['Aggregate', 'Bounded context'])
    expect(shelves[0]?.groups.map(group => group.subject)).toEqual(['agg.b'])
  })

  it('answers one shelf where every subject is the same kind', () => {
    const shelves = shelvesOf(groups, () => ({ id: 'boundedContext', label: 'Bounded context' }))
    expect(shelves).toHaveLength(1)
    expect(shelves[0]?.groups).toHaveLength(2)
  })

  it('still shelves a subject whose kind the graph no longer holds', () => {
    const shelves = shelvesOf(groups, () => undefined)
    expect(shelves).toHaveLength(1)
    expect(shelves[0]?.label).toBe('')
  })
})
