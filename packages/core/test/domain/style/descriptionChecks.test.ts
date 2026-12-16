import { describe, expect, it } from 'vitest'
import { descriptionOpeningProblem, plainTextMarkdown } from '../../../src/index.js'

describe('braid\'s own form checks', () => {
  it('asks a description to open with a paragraph', () => {
    expect(descriptionOpeningProblem('Amount must be positive.\n\n## Rationale\n\nRefunds.')).toBeUndefined()
    expect(descriptionOpeningProblem('## Rationale\n\nRefunds.')).toContain('a heading')
    expect(descriptionOpeningProblem('- one\n- two')).toContain('a list')
  })

  it('finds Markdown in a plain-text field', () => {
    expect(plainTextMarkdown('Create Order (建立訂單)')).toBeUndefined()
    expect(plainTextMarkdown('**Create** Order')).toBe('bold markers')
    expect(plainTextMarkdown('Run `deploy`')).toBe('a code span')
  })
})
