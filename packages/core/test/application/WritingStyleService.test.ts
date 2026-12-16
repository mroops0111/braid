import type { GraphOperation, ModelSnapshot } from '@braidhq/schema'
import type { StyleChecker, StyleDocument } from '../../src/index.js'
import { NodeId, NodeTypeId } from '@braidhq/schema'
import { makeOntology, makeWorkspace } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { PluginRegistry, WritingStyleService } from '../../src/index.js'

const rule = NodeTypeId.parse('rule')
const existing: ModelSnapshot = {
  nodes: [{ id: NodeId.parse('rule.old'), type: rule, name: 'Old', description: 'Old.', status: 'draft', metadata: { sourceReferences: [] } }],
  edges: [],
}

function registry(): PluginRegistry {
  const registry = new PluginRegistry()
  registry.register(makeOntology({ nodeTypes: [{ id: rule, label: 'Rule' }] }))
  return registry
}

/** A checker that fixes `MCP 協定` spacing and reports every semicolon, as subedit would. */
function fakeChecker(seen: StyleDocument[][] = []): StyleChecker {
  return {
    review: async (_config, documents, { fix }) => {
      seen.push([...documents])
      const fixed = new Map<string, string>()
      for (const document of documents) {
        if (fix && document.text.includes('MCP協定'))
          fixed.set(document.key, document.text.replace('MCP協定', 'MCP 協定'))
      }
      const findings = documents.flatMap(document => document.text.includes(';')
        ? [{ key: document.key, rule: 'subedit.Semicolon', message: 'Semicolon found.', line: 1 }]
        : [])
      return { fixed, findings }
    },
  }
}

const operations: GraphOperation[] = [
  { operation: 'addNode', payload: { id: NodeId.parse('rule.new'), type: rule, name: 'New', description: '使用MCP協定。', status: 'draft' } },
  { operation: 'updateNodes', updates: [{ nodeId: NodeId.parse('rule.old'), patch: { description: 'One; two.' } }] },
  { operation: 'updateNode', nodeId: NodeId.parse('rule.old'), patch: { status: 'completed' } },
]

describe('WritingStyleService', () => {
  it('applies the mechanical fixes to the descriptions the operations write, and leaves the rest alone', async () => {
    const service = new WritingStyleService({ pluginRegistry: registry(), checker: fakeChecker() })

    const polished = await service.polish(makeWorkspace(), existing, operations)

    expect(polished[0]).toMatchObject({ payload: { description: '使用MCP 協定。' } })
    // Nothing in it was fixed, so it comes back as the same operation, which is how a caller tells.
    expect(polished[1]).toBe(operations[1])
    expect(polished[2]).toBe(operations[2])
  })

  it('reads only what the operations write, typing an updated node from the graph', async () => {
    const seen: StyleDocument[][] = []
    const service = new WritingStyleService({ pluginRegistry: registry(), checker: fakeChecker(seen) })

    await service.review(makeWorkspace(), existing, operations)

    expect(seen[0]!.map(document => [document.key, document.nodeType, document.locale])).toEqual([
      ['0', 'rule', 'zh-Hant'],
      ['1.0', 'rule', 'en'],
    ])
  })

  it('reports what needs a rewrite as a warning pinned to its node and line', async () => {
    const service = new WritingStyleService({ pluginRegistry: registry(), checker: fakeChecker() })

    const issues = await service.review(makeWorkspace(), existing, operations)

    expect(issues).toEqual([{ code: 'style.subedit.Semicolon', severity: 'warning', message: 'Semicolon found.', nodeId: 'rule.old', path: 'description:1' }])
  })

  it('runs braid\'s own checks with no checker, and notes rather than fails when the checker cannot run', async () => {
    const broken: StyleChecker = {
      review: async () => {
        throw new Error('uvx missing')
      },
    }
    const opening: GraphOperation[] = [{ operation: 'addNode', payload: { type: rule, name: '**New**', description: '- a list first', status: 'draft' } }]

    const withoutChecker = await new WritingStyleService({ pluginRegistry: registry() }).review(makeWorkspace(), existing, opening)
    const withBroken = await new WritingStyleService({ pluginRegistry: registry(), checker: broken }).review(makeWorkspace(), existing, opening)

    expect(withoutChecker.map(issue => issue.code)).toEqual(['style.markdown-in-plain-text', 'style.description-opening'])
    expect(withBroken.map(issue => [issue.code, issue.severity])).toEqual([
      ['style.markdown-in-plain-text', 'warning'],
      ['style.description-opening', 'warning'],
      ['style.unavailable', 'info'],
    ])
  })

  it('names a workspace file that does not parse in the guide, rather than failing the run', async () => {
    const service = new WritingStyleService({ pluginRegistry: registry(), source: {
      load: async () => {
        throw new Error('bad toml')
      },
    } })

    expect(await service.guide(makeWorkspace())).toContain('could not be read')
  })
})
