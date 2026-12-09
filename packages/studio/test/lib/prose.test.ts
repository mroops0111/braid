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
})
