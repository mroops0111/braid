import type { ValidationIssue } from '@braidhq/schema'
import { ValidationIssue as ValidationIssueSchema } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { issuesWorthReporting } from '../../../src/domain/hitl/issuesWorthReporting.js'

/** Parsed rather than cast, so the fixture carries the same brands an issue from a validator would. */
function issue(overrides: Record<string, unknown>): ValidationIssue {
  return ValidationIssueSchema.parse({ code: 'structural.cardinality-to', severity: 'warning', message: 'A message.', ...overrides })
}

describe('issuesWorthReporting', () => {
  it('reports an issue on a target the call named, though it was there before', () => {
    const held = issue({ nodeId: 'n-a' })
    expect(issuesWorthReporting({ before: [held], after: [held], named: ['node:n-a'], draftWasEmpty: false })).toEqual([held])
  })

  // The write named n-a, and the issue it caused is on n-b, which the caller would not think to check.
  it('reports an issue the call newly caused on a target it did not name', () => {
    const caused = issue({ nodeId: 'n-b' })
    expect(issuesWorthReporting({ before: [], after: [caused], named: ['node:n-a'], draftWasEmpty: false })).toEqual([caused])
  })

  it('leaves out an issue that was there before on a target the call did not name', () => {
    const old = issue({ nodeId: 'n-b' })
    expect(issuesWorthReporting({ before: [old], after: [old], named: ['node:n-a'], draftWasEmpty: false })).toEqual([])
  })

  // A count in the wording moves with the graph, while the issue stays the same one.
  it('treats an issue whose count in the message changed as the one already known', () => {
    const before = issue({ nodeId: 'n-b', message: 'Has 2 incoming openHostService edges.' })
    const after = issue({ nodeId: 'n-b', message: 'Has 3 incoming openHostService edges.' })
    expect(issuesWorthReporting({ before: [before], after: [after], named: [], draftWasEmpty: false })).toEqual([])
  })

  // One code on one node, told apart only by the edge type its message names.
  it('reports a second issue of the same code on the same node as new', () => {
    const known = issue({ nodeId: 'n-x', message: 'Has 2 incoming openHostService edges.' })
    const caused = issue({ nodeId: 'n-x', message: 'Has 2 incoming publishedLanguage edges.' })
    expect(issuesWorthReporting({ before: [known], after: [known, caused], named: [], draftWasEmpty: false })).toEqual([caused])
  })

  it('reports an issue that turned from a warning into an error as new', () => {
    const before = issue({ nodeId: 'n-b' })
    const after = issue({ nodeId: 'n-b', severity: 'error' })
    expect(issuesWorthReporting({ before: [before], after: [after], named: [], draftWasEmpty: false })).toEqual([after])
  })

  it('tells apart issues that differ only in their path', () => {
    const before = issue({ nodeId: 'n-b', path: 'metadata.sourceReferences' })
    const after = issue({ nodeId: 'n-b', path: 'metadata.missingRoles' })
    expect(issuesWorthReporting({ before: [before], after: [after], named: [], draftWasEmpty: false })).toEqual([after])
  })

  it('reports an error that was there before when the draft was empty, and no warning', () => {
    const blocking = issue({ nodeId: 'n-b', severity: 'error' })
    const warning = issue({ nodeId: 'n-c' })
    expect(issuesWorthReporting({ before: [blocking, warning], after: [blocking, warning], named: [], draftWasEmpty: true })).toEqual([blocking])
  })
})
