import type { EmittedBlock } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { trustSummary } from '../../../src/components/blocks/trustSummary'

function emitted(id: string, block: Record<string, unknown>): EmittedBlock {
  return { id, block } as unknown as EmittedBlock
}

function ref(uri: string): Record<string, unknown> {
  return { provenance: 'run', reference: { sourceId: 'spec', location: { uri } } }
}

describe('trustSummary', () => {
  it('counts each source once across turns, and what was read but left out', () => {
    const blocks = [
      emitted('t1', { call: 'showTrace', searched: [], read: [ref('a.md'), ref('b.md')], cited: [], skipped: [{ ref: ref('b.md'), why: 'off topic' }] }),
      emitted('t2', { call: 'showTrace', searched: [], read: [ref('a.md'), ref('c.md')], cited: [], skipped: [] }),
    ]
    expect(trustSummary(blocks)).toMatchObject({ traced: true, sources: 3, consistent: 0, conflicts: 0, firstConflictId: null })
  })

  it('counts findings by verdict and points at the first conflict', () => {
    const blocks = [
      emitted('f1', { call: 'showFinding', verdict: 'consistent' }),
      emitted('f2', { call: 'showFinding', verdict: 'conflict' }),
      emitted('f3', { call: 'showFinding', verdict: 'conflict' }),
    ]
    expect(trustSummary(blocks)).toMatchObject({ traced: false, consistent: 1, conflicts: 2, firstConflictId: 'f2' })
  })

  it('counts an unverifiable finding as neither consistent nor in conflict', () => {
    const blocks = [emitted('f1', { call: 'showFinding', verdict: 'unverifiable' })]
    expect(trustSummary(blocks)).toMatchObject({ consistent: 0, conflicts: 0 })
  })
})
