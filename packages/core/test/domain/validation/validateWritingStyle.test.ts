import type { GraphNode, NodeTypeId, WritingStyle } from '@braidhq/schema'
import { makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { validateWritingStyle } from '../../../src/index.js'

function codesFor(node: GraphNode, style?: WritingStyle): string[] {
  return validateWritingStyle([node], style).map(issue => `${issue.code}@${issue.path}:${issue.severity}`)
}

const rule = 'rule' as NodeTypeId

describe('validateWritingStyle', () => {
  describe('render guards', () => {
    it('flags markdown in a name, whatever the workspace declares', () => {
      expect(codesFor(makeNode('n', { name: '**Create Order**' }), { checks: {} }))
        .toEqual(['style.markdown-in-name@name:warning'])
    })

    it('flags a description that opens with a list or a bold label', () => {
      expect(codesFor(makeNode('a', { description: '- one\n- two' }))).toEqual(['style.first-block-not-prose@description:warning'])
      expect(codesFor(makeNode('b', { description: '**What it is**\n\nAn order.' }))).toEqual(['style.first-block-not-prose@description:warning'])
    })

    it('passes a description that opens with prose', () => {
      expect(codesFor(makeNode('n', { description: 'An order a buyer places.\n\n- one\n- two' }))).toEqual([])
    })
  })

  describe('language', () => {
    const zhHant: WritingStyle = { language: 'zh-Hant' }

    it('flags an English paragraph inside a Chinese description', () => {
      const node = makeNode('n', {
        name: '建立訂單',
        description: '買家確認購物車後建立訂單。\n\nThe order is created once the buyer confirms the cart contents.',
      })
      const [issue] = validateWritingStyle([node], zhHant)
      expect(issue).toMatchObject({ code: 'style.language', path: 'description', severity: 'warning' })
      expect(issue!.message).toContain('The order is created')
    })

    it('accepts Latin terms and parenthesised code names inside Chinese prose', () => {
      const node = makeNode('n', {
        name: '建立訂單 (CreateOrder)',
        description: '使用者在 Studio 送出 Proposal 後，系統會一次套用所有變更 (`applyProposal`)。',
      })
      expect(codesFor(node, zhHant)).toEqual([])
    })

    it('flags an English name in a Chinese workspace', () => {
      expect(codesFor(makeNode('n', { name: 'Create Order' }), zhHant)).toEqual(['style.language@name:warning'])
    })

    it('flags Simplified characters where the workspace writes Traditional', () => {
      const issues = validateWritingStyle([makeNode('n', { name: '订单处理', description: '这个订单会发送通知。' })], zhHant)
      expect(issues.map(issue => issue.path)).toEqual(['name', 'description'])
      expect(issues[1]!.message).toContain('Simplified')
    })

    it('flags Chinese lines in an English workspace and honours the declared level', () => {
      const node = makeNode('n', { name: 'Create Order', description: 'Places an order.\n\n買家確認購物車後建立訂單。' })
      expect(codesFor(node, { language: 'en', checks: { language: 'error' } })).toEqual(['style.language@description:error'])
    })

    it('checks nothing about language when the workspace declares none', () => {
      expect(codesFor(makeNode('n', { name: '建立訂單', description: 'Places an order for the buyer once confirmed.' }))).toEqual([])
    })
  })

  describe('templates', () => {
    const style: WritingStyle = {
      templates: { [rule]: { sections: [{ title: 'Why', required: true }, { title: 'Caveats', required: false }] } },
    }

    it('flags a required section the description lacks', () => {
      const node = makeNode('n', { type: rule, description: 'An order holds at most 50 lines.' })
      expect(codesFor(node, style)).toEqual(['style.template-missing-section@description:warning'])
    })

    it('passes once the required section opens with its bold title', () => {
      const node = makeNode('n', { type: rule, description: 'An order holds at most 50 lines.\n\n**Why**\n\nThe warehouse picks at most 50 lines per run.' })
      expect(codesFor(node, style)).toEqual([])
    })

    it('leaves types without a template alone', () => {
      expect(codesFor(makeNode('n', { description: 'An order.' }), style)).toEqual([])
    })
  })

  describe('structure', () => {
    it('flags a long description written only in paragraphs, and not one with a list', () => {
      const essay = `${'The order moves through review before it ships. '.repeat(10)}\n\n${'Each step can fail. '.repeat(10)}`
      expect(codesFor(makeNode('a', { description: essay }))).toEqual(['style.unstructured-long@description:warning'])
      expect(codesFor(makeNode('b', { description: `${essay}\n\n- one\n- two` }))).toEqual([])
    })
  })

  describe('house rules', () => {
    const strict: WritingStyle = { checks: { 'punctuation': 'warning', 'cjk-spacing': 'warning', 'fullwidth-parens': 'warning' } }

    it('stay off until a workspace turns them on', () => {
      const node = makeNode('n', { description: '訂單有三種狀態；預設是draft（草稿）。' })
      expect(codesFor(node)).toEqual([])
      expect(codesFor(node, strict).sort()).toEqual([
        'style.cjk-spacing@description:warning',
        'style.fullwidth-parens@description:warning',
        'style.punctuation@description:warning',
      ])
    })

    it('flag a mid-sentence colon but not a list label, a lead-in, a time, or a node token', () => {
      const clean = makeNode('a', { description: 'Shipping runs twice a day at 10:30 for @node:order.\n\nThe states are as follows:\n\n- **Owner**: the buyer\n- Limit: 50 lines' })
      expect(codesFor(clean, strict)).toEqual([])
      const colon = makeNode('b', { description: 'One rule matters here: an order never ships twice.' })
      expect(codesFor(colon, strict)).toEqual(['style.punctuation@description:warning'])
    })

    it('ignore punctuation inside code', () => {
      const node = makeNode('n', { description: 'Run the check before shipping.\n\n```ts\nconst a = 1; const b = { x: 2 }\n```' })
      expect(codesFor(node, strict)).toEqual([])
    })
  })
})
