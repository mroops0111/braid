import type { GraphEdge, GraphNode, NodeTypeDescriptor, NodeTypeId } from '@braidhq/schema'
import type { SessionGroup } from '../../src/lib/conversations'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { collapseDuplicateTitles, filterAnswers, largestRegions, nodesNamedIn, withoutNode } from '../../src/pages/askDerive'

function group(groupId: string, firstPrompt: string, title: string | null = null): SessionGroup {
  return { groupId, sessionId: groupId, records: [], firstPrompt, skillId: 'ask', lastStartedAt: '2026-01-01T00:00:00Z', title, startedBy: null }
}

describe('filterAnswers', () => {
  const groups = [group('a', 'What is Signing Order?'), group('b', 'Public form owners', 'Form ownership')]

  it('matches the title or the opening question, ignoring case', () => {
    expect(filterAnswers(groups, 'signing').map(one => one.groupId)).toEqual(['a'])
    expect(filterAnswers(groups, 'OWNERSHIP').map(one => one.groupId)).toEqual(['b'])
    expect(filterAnswers(groups, 'public form').map(one => one.groupId)).toEqual(['b'])
  })

  it('finds a mention by the name it reads as', () => {
    const mentioned = [group('c', 'Explain @node:ctx.publicForm')]
    const readable = (text: string): string => text.replace('@node:ctx.publicForm', 'Public Form')
    expect(filterAnswers(mentioned, 'public form', readable).map(one => one.groupId)).toEqual(['c'])
    expect(filterAnswers(mentioned, 'public form')).toEqual([])
  })

  it('keeps everything for an empty query', () => {
    expect(filterAnswers(groups, '  ')).toHaveLength(2)
  })
})

describe('collapseDuplicateTitles', () => {
  it('lists a repeated title once, under its latest conversation, with the rest behind it', () => {
    const runs = collapseDuplicateTitles([
      group('new', 'Explain Public Form'),
      group('other', 'Explain Template'),
      group('old', ' explain  public form'),
    ])
    expect(runs.map(run => run.latest.groupId)).toEqual(['new', 'other'])
    expect(runs[0]!.older.map(one => one.groupId)).toEqual(['old'])
    expect(runs[1]!.older).toEqual([])
  })
})

describe('largestRegions', () => {
  const types: NodeTypeDescriptor[] = [
    { id: 'context' as NodeTypeId, label: { en: 'Context' }, renderHint: { container: true } },
    { id: 'aggregate' as NodeTypeId, label: { en: 'Aggregate' }, renderHint: { expandedUnder: 'context' as NodeTypeId } },
  ]
  const node = (id: string, type: string, name = id): GraphNode => makeNode(id, { type: type as NodeTypeId, name })
  const edge = (from: string, to: string): GraphEdge => makeEdge(`${from}-${to}`, from, to)

  it('orders container nodes by how many nodes they hold', () => {
    const nodes = [node('small', 'context', 'Small'), node('big', 'context', 'Big'), node('a1', 'aggregate'), node('a2', 'aggregate'), node('a3', 'aggregate')]
    const edges = [edge('big', 'a1'), edge('big', 'a2'), edge('small', 'a3')]
    expect(largestRegions(nodes, edges, types, 5)).toEqual([
      { id: 'big', name: 'Big', size: 3 },
      { id: 'small', name: 'Small', size: 2 },
    ])
    expect(largestRegions(nodes, edges, types, 1)).toHaveLength(1)
  })

  it('offers nothing when the ontology declares no container type', () => {
    expect(largestRegions([node('x', 'aggregate')], [], [types[1]!], 5)).toEqual([])
  })
})

describe('nodesNamedIn', () => {
  it('reads node references as whole tokens, so one id is never taken for the start of another', () => {
    const named = nodesNamedIn('How does @node:ctx.orderLine relate to @node:ctx.billing?')
    expect([...named]).toEqual(['ctx.orderLine', 'ctx.billing'])
    expect(named.has('ctx.order')).toBe(false)
  })
})

describe('withoutNode', () => {
  it('takes out only the whole token naming the node, leaving a longer id that starts the same', () => {
    expect(withoutNode('@node:ctx.order and @node:ctx.orderLine', 'ctx.order')).toBe('and @node:ctx.orderLine')
  })

  it('closes up the space a token leaves in the middle of a question', () => {
    expect(withoutNode('Compare @node:ctx.a with @node:ctx.b', 'ctx.a')).toBe('Compare with @node:ctx.b')
  })
})
