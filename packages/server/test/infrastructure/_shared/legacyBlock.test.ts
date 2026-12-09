import { describe, expect, it } from 'vitest'
import { upgradeLegacyBlockIn } from '../../../src/infrastructure/_shared/legacyBlock.js'

describe('upgradeLegacyBlockIn', () => {
  it('turns a single audience into a list, with both meaning everyone', () => {
    expect(upgradeLegacyBlockIn({ id: 'b1', block: { call: 'showAnswer', audience: 'business' } })).toEqual({ id: 'b1', block: { call: 'showAnswer', audiences: ['business'] } })
    expect(upgradeLegacyBlockIn({ id: 'b2', block: { call: 'showAnswer', audience: 'both' } })).toEqual({ id: 'b2', block: { call: 'showAnswer', audiences: [] } })
  })

  it('renames agent-read provenance at any depth, and keeps a block already in today\'s shape', () => {
    const upgraded = upgradeLegacyBlockIn({ block: { call: 'showTrace', audiences: ['engineering'], read: [{ provenance: 'agent-read' }] } })
    expect(upgraded).toEqual({ block: { call: 'showTrace', audiences: ['engineering'], read: [{ provenance: 'agent' }] } })
  })

  it('passes through anything that holds no block', () => {
    expect(upgradeLegacyBlockIn(null)).toBeNull()
    expect(upgradeLegacyBlockIn({ type: 'message' })).toEqual({ type: 'message' })
  })
})
