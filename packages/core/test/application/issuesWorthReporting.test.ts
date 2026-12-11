import type { EdgeId, NodeId, ValidationCode, ValidationIssue } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { issuesWorthReporting } from '../../src/index.js'

function issue(overrides: Omit<Partial<ValidationIssue>, 'nodeId' | 'edgeId'> & { nodeId?: string, edgeId?: string }): ValidationIssue {
  return {
    code: 'structural.cardinality-from' as ValidationCode,
    severity: 'warning',
    message: 'A message.',
    ...(overrides.severity ? { severity: overrides.severity } : {}),
    ...(overrides.message ? { message: overrides.message } : {}),
    ...(overrides.nodeId ? { nodeId: overrides.nodeId as NodeId } : {}),
    ...(overrides.edgeId ? { edgeId: overrides.edgeId as EdgeId } : {}),
  }
}

describe('issuesWorthReporting', () => {
  it('reports an issue on a target the call named, though it was there before', () => {
    const held = issue({ nodeId: 'n-a' })
    expect(issuesWorthReporting({ before: [held], after: [held], named: ['node:n-a'], firstWrite: false })).toEqual([held])
  })

  // The write named n-a, and the issue it caused is on n-b, which the caller would not think to check.
  it('reports an issue the call newly caused on a target it did not name', () => {
    const caused = issue({ nodeId: 'n-b' })
    expect(issuesWorthReporting({ before: [], after: [caused], named: ['node:n-a'], firstWrite: false })).toEqual([caused])
  })

  it('leaves out an issue that was there before on a target the call did not name', () => {
    const old = issue({ nodeId: 'n-b' })
    expect(issuesWorthReporting({ before: [old], after: [old], named: ['node:n-a'], firstWrite: false })).toEqual([])
  })

  // A count in the wording moves with the graph, while the issue stays the same one.
  it('treats an issue whose message changed as the one already known', () => {
    const before = issue({ nodeId: 'n-b', message: 'Has 2 parents.' })
    const after = issue({ nodeId: 'n-b', message: 'Has 3 parents.' })
    expect(issuesWorthReporting({ before: [before], after: [after], named: [], firstWrite: false })).toEqual([])
  })

  it('reports an error that was there before, once, on the draft\'s first write', () => {
    const blocking = issue({ nodeId: 'n-b', severity: 'error' })
    const warning = issue({ nodeId: 'n-c' })
    expect(issuesWorthReporting({ before: [blocking, warning], after: [blocking, warning], named: [], firstWrite: true })).toEqual([blocking])
  })
})
