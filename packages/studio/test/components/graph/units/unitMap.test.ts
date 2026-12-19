import type { UnitRelation } from '@braidhq/schema'
import { isDirectedKind } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { displayNames, unitFocus } from '../../../../src/components/graph/units/unitMap'

const OPEN = { reason: () => 'why', budget: 50, expanded: new Set<string>() }

function relation(kind: UnitRelation['kind'], from: string, to: string): UnitRelation {
  return { kind, from, to, directed: isDirectedKind(kind), weight: 1, nodeIds: [], edgeIds: [] }
}

describe('unitFocus', () => {
  it('draws one line to each related unit, carrying every relation between the two', () => {
    const { members, edges } = unitFocus([
      relation('sharedGroup', 'a', 'b'),
      relation('crossEdge', 'b', 'a'),
      relation('crossEdge', 'a', 'c'),
      relation('sharedNode', 'b', 'c'),
    ], 'a', { ...OPEN, hidden: new Set() })
    expect(members).toEqual(['a', 'b', 'c'])
    expect(edges.map(edge => [edge.from, edge.to, edge.arrow, edge.relations.length])).toEqual([
      ['b', 'a', 'forward', 2],
      ['a', 'c', 'forward', 1],
    ])
  })

  it('points both ways when a change travels each way, and leaves out the kinds hidden', () => {
    const relations = [relation('crossEdge', 'a', 'b'), relation('crossEdge', 'b', 'a'), relation('sharedNode', 'a', 'c')]
    expect(unitFocus(relations, 'a', { ...OPEN, hidden: new Set() }).edges.map(edge => edge.arrow)).toEqual(['both', 'none'])
    expect(unitFocus(relations, 'a', { ...OPEN, hidden: new Set(['crossEdge']) }).members).toEqual(['a', 'c'])
  })
})

describe('unitFocus past its budget', () => {
  const relations = [
    relation('crossEdge', 'a', 'b'),
    relation('crossEdge', 'a', 'c'),
    relation('crossEdge', 'a', 'd'),
    relation('crossEdge', 'e', 'a'),
  ]

  it('folds units related the same way for the same reason into one stack, and leaves the rest whole', () => {
    const focus = unitFocus(relations, 'a', { ...OPEN, hidden: new Set(), budget: 2 })
    expect(focus.members).toEqual(['a', 'e'])
    expect(focus.stacks.map(stack => stack.keys)).toEqual([['b', 'c', 'd']])
    expect(focus.edges.map(edge => [edge.from, edge.to, edge.relations.length])).toEqual([
      ['e', 'a', 1],
      ['a', focus.stacks[0]!.id, 3],
    ])
  })

  it('draws an expanded stack whole again', () => {
    const folded = unitFocus(relations, 'a', { ...OPEN, hidden: new Set(), budget: 2 })
    const open = unitFocus(relations, 'a', { ...OPEN, hidden: new Set(), budget: 2, expanded: new Set([folded.stacks[0]!.id]) })
    expect(open.stacks).toEqual([])
    expect(open.members).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
})

describe('displayNames', () => {
  it('leaves off the prefix and suffix most names share, and keeps a name that would empty', () => {
    const names = displayNames([
      { key: '1', name: 'REF_001 Alpha_Note' },
      { key: '2', name: 'REF_002 Beta_Note' },
      { key: '3', name: 'Overview' },
    ])
    expect([...names.values()]).toEqual(['001 Alpha', '002 Beta', 'Overview'])
  })

  it('keeps both names whole when there are only two', () => {
    const names = displayNames([{ key: '1', name: 'Order Service Note' }, { key: '2', name: 'Payment' }])
    expect([...names.values()]).toEqual(['Order Service Note', 'Payment'])
  })
})
