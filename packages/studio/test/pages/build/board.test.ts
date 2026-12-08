import type { CoverageCard, GraphEdge, GraphNode, NodeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { indexRegions, readHierarchy } from '@/components/graph/map/regions'
import { firstSentence, homeRegion, pipelineState, regionsOf, runAllScope } from '@/pages/build/board'

function card(overrides: Partial<CoverageCard>): CoverageCard {
  return {
    sourceId: 'docs',
    path: 'a.md',
    name: 'A',
    state: 'covered',
    proposalIds: [],
    clarificationIds: [],
    driftIssueIds: [],
    nodeIds: [],
    ...overrides,
  } as CoverageCard
}

const node = (id: string, type: string, name = id): GraphNode => ({ id, type, name, metadata: {} }) as unknown as GraphNode
const edge = (from: string, to: string): GraphEdge => ({ id: `${from}-${to}`, fromNodeId: from, toNodeId: to, type: 'contains' }) as unknown as GraphEdge

const nodes = [
  node('ctx-a', 'context'),
  node('ctx-b', 'context'),
  node('agg-1', 'aggregate'),
  node('agg-2', 'aggregate'),
  node('agg-3', 'aggregate'),
  node('loose', 'actor'),
]
const edges = [edge('ctx-a', 'agg-1'), edge('ctx-a', 'agg-2'), edge('ctx-b', 'agg-3')]
const hierarchy = readHierarchy([
  { id: 'context', renderHint: { container: true } },
  { id: 'aggregate', renderHint: { expandedUnder: 'context' } },
  { id: 'actor' },
] as never)
const index = indexRegions(nodes, edges, hierarchy)
const byId = new Map(nodes.map(each => [each.id, each]))
const ids = (...list: string[]) => list as NodeId[]

describe('pipelineState', () => {
  it('keeps every pipeline state as the server judged it', () => {
    expect(pipelineState(card({ state: 'failed', driftIssueIds: ['d1'] as never }))).toBe('failed')
  })

  it('files a drifted document that the model took in under covered', () => {
    expect(pipelineState(card({ state: 'drifted', nodeIds: ids('agg-1') }))).toBe('covered')
    expect(pipelineState(card({ state: 'drifted', incorporatedSha: 'abc' as never }))).toBe('covered')
  })

  it('files a drifted document with nothing in the model under uncovered', () => {
    expect(pipelineState(card({ state: 'drifted' }))).toBe('uncovered')
  })
})

describe('regionsOf', () => {
  it('lists regions largest first, with unplaced nodes last, and counts types', () => {
    const out = regionsOf(ids('loose', 'agg-3', 'agg-1', 'agg-2', 'gone'), index, byId)
    expect(out.map(entry => entry.region)).toEqual(['ctx-a', 'ctx-b', null])
    expect(out[0]!.types).toEqual([{ type: 'aggregate', count: 2 }])
    expect(out.flatMap(entry => entry.nodeIds)).not.toContain('gone')
  })
})

describe('homeRegion', () => {
  it('picks the region most nodes land in', () => {
    expect(homeRegion(ids('agg-1', 'agg-2', 'agg-3'), index, byId)).toBe('ctx-a')
  })

  it('breaks a tie by snapshot order', () => {
    expect(homeRegion(ids('agg-3', 'agg-1'), index, byId)).toBe('ctx-a')
  })

  it('is null when no node lands in a region', () => {
    expect(homeRegion(ids('loose'), index, byId)).toBeNull()
  })
})

describe('firstSentence', () => {
  it('cuts at the first sentence end, in either script', () => {
    expect(firstSentence('Timed out. Retried twice.')).toBe('Timed out.')
    expect(firstSentence('逾時。重試兩次。')).toBe('逾時。')
  })

  it('keeps a line with no sentence end whole, up to its first break', () => {
    expect(firstSentence('exit 1\nstack trace')).toBe('exit 1')
  })
})

describe('runAllScope', () => {
  it('keeps a drifted card out of a run-all even where its pipeline state groups it as unread', () => {
    const drifted = card({ path: 'drifted.md', state: 'drifted' })
    const unread = card({ path: 'unread.md', state: 'uncovered' })
    expect(pipelineState(drifted)).toBe('uncovered')
    expect(runAllScope([drifted, unread]).map(one => one.path)).toEqual(['unread.md'])
  })
})
