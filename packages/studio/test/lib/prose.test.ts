import { describe, expect, it } from 'vitest'
import { firstSentence } from '@/lib/prose'

describe('firstSentence', () => {
  it('cuts at the first sentence end, in either script', () => {
    expect(firstSentence('Timed out. Retried twice.')).toBe('Timed out.')
    expect(firstSentence('逾時。重試兩次。')).toBe('逾時。')
  })

  it('keeps a line with no sentence end whole, up to its first break', () => {
    expect(firstSentence('exit 1\nstack trace')).toBe('exit 1')
  })

  it('does not cut at a stop inside a version or a path', () => {
    expect(firstSentence('v1.2 failed to start. Retried.')).toBe('v1.2 failed to start.')
    expect(firstSentence('Read docs/a.md then stopped')).toBe('Read docs/a.md then stopped')
  })
})
