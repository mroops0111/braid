import type { NodeTypeDescriptor } from '../../../src/index.js'
import { NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { composeStyleConfig, DEFAULT_STYLE, descriptionLocale, descriptionOpeningProblem, plainTextMarkdown, renderWritingGuide } from '../../../src/index.js'

const rule: NodeTypeDescriptor = {
  id: NodeTypeId.parse('rule'),
  label: 'Rule',
  descriptionTemplate: {
    sections: [
      { title: { 'en': 'Rationale', 'zh-Hant': '業務原因' }, hint: 'Why the business cares.' },
      { title: 'Cases', hint: 'Each case.', optional: true, content: ['list'] },
    ],
  },
}
const event: NodeTypeDescriptor = { id: NodeTypeId.parse('event'), label: 'Event' }

describe('composeStyleConfig', () => {
  it('gives each templated type one template per language, with its headings in that language', () => {
    const config = composeStyleConfig([rule, event])

    expect(config.templates.map(template => `${template.nodeType}-${template.locale}`)).toEqual(['rule-en', 'rule-zh-Hant'])
    expect(config.templates[1]!.sections.map(section => section.title)).toEqual(['業務原因', 'Cases'])
    expect(config.settings).toEqual(DEFAULT_STYLE)
  })

  it('lets a list section open straight into its list, while a prose section keeps its lead', () => {
    const [template] = composeStyleConfig([rule]).templates

    expect(template!.sections[0]).not.toHaveProperty('lead')
    expect(template!.sections[1]).toMatchObject({ optional: true, content: ['list'], lead: false })
  })

  it('replaces a type\'s template with the workspace\'s, dropping the paths braid assigns itself', () => {
    const config = composeStyleConfig([rule], {
      templates: { rule: { strict: false, paths: ['anything/*.md'], sections: [{ title: '理由' }] } },
    })

    expect(config.templates).toHaveLength(2)
    expect(config.templates[0]).toMatchObject({ options: { strict: false }, sections: [{ title: '理由' }] })
    expect(config.templates[0]!.options).not.toHaveProperty('paths')
    expect(config.problems).toEqual([])
  })

  it('lays the workspace\'s settings over braid\'s, key by key', () => {
    const config = composeStyleConfig([], { rules: { 'subedit.Semicolon': 'off' }, surfaces: { markdown: { 'code-blocks': true } } })

    expect(config.settings).toEqual({
      rules: { 'subedit.Semicolon': 'off' },
      surfaces: { 'comments': 'off', 'commit-messages': 'off', 'markdown': { 'code-blocks': true } },
    })
  })

  it('reports a template for an unknown type, or one with no sections, and keeps going', () => {
    const config = composeStyleConfig([rule], { templates: { ghost: { sections: [] }, rule: { hint: 'no sections' } } })

    expect(config.problems).toHaveLength(2)
    expect(config.templates.map(template => template.sections[0]!.title)).toEqual(['Rationale', '業務原因'])
  })
})

describe('descriptionLocale', () => {
  it('reads a description by the script that outweighs the other', () => {
    expect(descriptionLocale('Refunds stay positive (退款).')).toBe('en')
    expect(descriptionLocale('發文者可以刪除自己的任務 (Delete Task)。')).toBe('zh-Hant')
  })
})

describe('braid\'s own form checks', () => {
  it('asks a description to open with a paragraph', () => {
    expect(descriptionOpeningProblem('Amount must be positive.\n\n### Rationale\n\nRefunds.')).toBeUndefined()
    expect(descriptionOpeningProblem('### Rationale\n\nRefunds.')).toContain('a heading')
    expect(descriptionOpeningProblem('- one\n- two')).toContain('a list')
  })

  it('finds Markdown in a plain-text field', () => {
    expect(plainTextMarkdown('Create Order (建立訂單)')).toBeUndefined()
    expect(plainTextMarkdown('**Create** Order')).toBe('bold markers')
    expect(plainTextMarkdown('Run `deploy`')).toBe('a code span')
  })
})

describe('renderWritingGuide', () => {
  it('lists each template\'s headings in every language, and what the workspace switched off', () => {
    const guide = renderWritingGuide(composeStyleConfig([rule], { rules: { 'subedit.EmDash': 'off' } }))

    expect(guide).toContain('| Rationale | 業務原因 | Yes | Why the business cares. |')
    expect(guide).toContain('| Cases | Cases | No | Each case. As a list. |')
    expect(guide).toContain('`subedit.EmDash` is switched off here')
  })
})
