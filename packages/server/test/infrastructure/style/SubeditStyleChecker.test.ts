import type { NodeTypeDescriptor } from '@braidhq/core'
import { spawnSync } from 'node:child_process'
import { composeStyleConfig } from '@braidhq/core'
import { NodeTypeId } from '@braidhq/schema'
import { parse } from 'smol-toml'
import { describe, expect, it } from 'vitest'
import { SubeditStyleChecker, subeditToml } from '../../../src/infrastructure/style/SubeditStyleChecker.js'

const rule: NodeTypeDescriptor = {
  id: NodeTypeId.parse('rule'),
  label: 'Rule',
  descriptionTemplate: {
    sections: [
      { title: { 'en': 'Rationale', 'zh-Hant': '業務原因' }, hint: 'Why the business cares.' },
      { title: 'Notes', hint: 'Anything else.', optional: true },
    ],
  },
}

describe('subeditToml', () => {
  it('binds each template to the folder its type and language are written in', () => {
    const toml = parse(subeditToml(composeStyleConfig([rule]))) as { templates: Record<string, { paths: string[], sections: { title: string }[] }> }

    expect(Object.keys(toml.templates)).toEqual(['rule-en', 'rule-zh-Hant'])
    expect(toml.templates['rule-zh-Hant']).toMatchObject({ paths: ['nodes/zh-Hant/rule/*.md'], sections: [{ title: '業務原因' }, { title: 'Notes' }] })
  })
})

const hasUvx = spawnSync('uvx', ['--version']).status === 0

describe.skipIf(!hasUvx)('SubeditStyleChecker against subedit', () => {
  const checker = new SubeditStyleChecker({ uvxBin: 'uvx' })
  const config = composeStyleConfig([rule])
  const documents = [
    { key: 'a', nodeType: rule.id, locale: 'zh-Hant' as const, text: '金額必須大於零，使用MCP協定（測試）。\n\n### 業務原因\n\n避免負數退款。' },
    { key: 'b', nodeType: rule.id, locale: 'en' as const, text: 'Amount must be positive.\n\n### Surfacing\n\nShown as an error.' },
  ]

  it('applies the mechanical fixes and reports only what needs a rewrite', async () => {
    const review = await checker.review(config, documents, { fix: true })

    expect(review.fixed.get('a')).toBe('金額必須大於零，使用 MCP 協定 (測試)。\n\n### 業務原因\n\n避免負數退款。')
    expect(review.fixed.has('b')).toBe(false)
    expect(review.findings.map(finding => [finding.key, finding.rule, finding.line])).toEqual(expect.arrayContaining([
      ['b', 'unexpected-section', 3],
      ['b', 'missing-section', expect.any(Number)],
    ]))
    expect(review.findings.find(finding => finding.rule === 'unexpected-section')!.message).toContain('The rule template')
    expect(review.findings.some(finding => finding.key === 'a')).toBe(false)
  }, 180_000)

  it('answers a text it fixed before from memory', async () => {
    const first = await checker.review(config, documents, { fix: true })
    const fixedA = { ...documents[0]!, text: first.fixed.get('a')! }

    const started = Date.now()
    const again = await checker.review(config, [fixedA], { fix: false })

    expect(again.findings).toEqual([])
    expect(Date.now() - started).toBeLessThan(50)
  }, 180_000)
})
