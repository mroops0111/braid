import type { NodeTypeDescriptor } from '../../../src/index.js'
import { NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { composeStyleConfig, DEFAULT_STYLE, descriptionLocale } from '../../../src/index.js'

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

  it('holds each language to the titles a workspace names in it, and leaves a language it does not name to the ontology', () => {
    const config = composeStyleConfig([rule], {
      templates: { rule: { sections: [{ title: { 'en': 'Reason', 'zh-Hant': '原因' } }, { title: { en: 'Cases' } }] } },
    })

    expect(config.templates.map(template => template.sections.map(section => section.title))).toEqual([
      ['Reason', 'Cases'],
      ['業務原因', 'Cases'],
    ])
    expect(config.problems).toEqual([expect.stringContaining('no zh-Hant title')])
  })

  it('ignores a section\'s content that is not a list of block kinds, and says so', () => {
    const config = composeStyleConfig([rule], { templates: { rule: { sections: [{ title: 'Cases', content: 'list' }] } } })

    expect(config.templates[0]!.sections).toEqual([{ title: 'Cases' }])
    expect(config.problems).toEqual([expect.stringContaining('`content`')])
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
