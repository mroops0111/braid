import type { NodeTypeDescriptor } from '../../../src/index.js'
import { NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { composeStyleConfig, renderWritingGuide } from '../../../src/index.js'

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

describe('renderWritingGuide', () => {
  it('lists each template\'s headings in every language, and what the workspace switched off', () => {
    const guide = renderWritingGuide(composeStyleConfig([rule], { rules: { 'subedit.EmDash': 'off' } }))

    expect(guide).toContain('| Rationale | 業務原因 | Yes | Why the business cares. |')
    expect(guide).toContain('| Cases | Cases | No | Each case. As a list. |')
    expect(guide).toContain('`subedit.EmDash` is switched off here')
  })

  it('gives each language its own table when a workspace names only one language\'s sections', () => {
    const guide = renderWritingGuide(composeStyleConfig([rule], { templates: { rule: { sections: [{ title: { en: 'Reason' } }] } } }))

    expect(guide).toContain('### `rule` (en)')
    expect(guide).toContain('| Reason | Yes |  |')
    expect(guide).toContain('### `rule` (zh-Hant)')
    expect(guide).toContain('| 業務原因 | Yes | Why the business cares. |')
  })

  it('renders a workspace section whose content was not a list of block kinds', () => {
    const guide = renderWritingGuide(composeStyleConfig([rule], { templates: { rule: { sections: [{ title: 'Cases', content: 'list' }] } } }))

    expect(guide).toContain('| Cases | Cases | Yes |  |')
    expect(guide).toContain('**Config Problem**')
  })
})
