import type { EdgeTypeId, GraphEdge, GraphNode, GraphOperation, ModelSnapshot, NodeId, SourceId, ValidationIssue } from '@braidhq/schema'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { changeTarget, describeProposalChange, descriptionExcerpt } from '../../../src/components/handoff/proposalChange'

function node(id: string, extra: Partial<GraphNode> = {}): GraphNode {
  return makeNode(id, {
    metadata: { sourceReferences: [{ sourceId: 'spec' as SourceId, location: { uri: 'a.md', startLine: 1, endLine: 2 } }] },
    ...extra,
  })
}

function edge(id: string, from: string, to: string): GraphEdge {
  return makeEdge(id, from, to, { type: 'dependsOn' as EdgeTypeId })
}

const current: ModelSnapshot = {
  nodes: [node('a'), node('b', { description: 'old text' }), node('c')],
  edges: [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')],
}

function issue(severity: ValidationIssue['severity'], target: { nodeId?: string, edgeId?: string }): ValidationIssue {
  return { code: 'x', severity, message: 'm', ...target } as ValidationIssue
}

describe('describeProposalChange', () => {
  it('lists an updated node with its fields before and after', () => {
    const ops = [{ operation: 'updateNode', nodeId: 'b', patch: { name: 'B renamed', description: 'new text', status: 'completed' } }] as GraphOperation[]
    const change = describeProposalChange(current, ops)
    expect(change.nodes).toHaveLength(1)
    const [updated] = change.nodes
    expect(updated!.kind).toBe('updated')
    expect(updated!.fields).toEqual([
      { field: 'name', kind: 'text', before: 'b', after: 'B renamed' },
      { field: 'status', kind: 'status', before: 'draft', after: 'completed' },
      { field: 'description', kind: 'text', before: 'old text', after: 'new text' },
    ])
  })

  it('reads list fields as what joins and what leaves', () => {
    const ops = [{
      operation: 'updateNode',
      nodeId: 'a',
      patch: { metadata: { sourceReferences: [{ sourceId: 'code', location: { uri: 'x.rb', startLine: 4 } }], missingRoles: ['code'] } },
    }] as GraphOperation[]
    const [updated] = describeProposalChange(current, ops).nodes
    expect(updated!.fields).toEqual([
      { field: 'sourceReferences', kind: 'list', added: ['code · x.rb:4'], removed: ['spec · a.md:1-2'] },
      { field: 'missingRoles', kind: 'list', added: ['code'], removed: [] },
    ])
  })

  it('counts an update that only rewrites drift, which the snapshot diff alone misses', () => {
    const drift = { id: 'd1', description: 'sources disagree', severity: 'warning', sourceReferences: [], raisedAt: '2026-01-01T00:00:00Z' }
    const ops = [{ operation: 'updateNode', nodeId: 'c', patch: { metadata: { sourceReferences: current.nodes[2]!.metadata.sourceReferences, driftIssues: [drift] } } }] as unknown as GraphOperation[]
    const [updated] = describeProposalChange(current, ops).nodes
    expect(updated!.kind).toBe('updated')
    expect(updated!.fields).toEqual([{ field: 'driftIssues', kind: 'list', added: ['sources disagree'], removed: [] }])
  })

  it('lists edges that go with a removed node, marked as cascaded', () => {
    const ops = [{ operation: 'removeNode', nodeId: 'b' }] as GraphOperation[]
    const change = describeProposalChange(current, ops)
    expect(change.nodes.map(item => [item.id, item.kind])).toEqual([['b', 'removed']])
    expect(change.edges.map(item => [item.id, item.kind, item.cascaded])).toEqual([
      ['e1', 'removed', true],
      ['e2', 'removed', true],
    ])
  })

  it('names added nodes so an edge to one can be read before it exists', () => {
    const ops = [
      { operation: 'addNode', payload: { id: 'n', type: 'rule', name: 'New Rule', status: 'draft' } },
      { operation: 'addEdge', payload: { id: 'e3', type: 'constrainedBy', fromNodeId: 'a', toNodeId: 'n' } },
    ] as GraphOperation[]
    const change = describeProposalChange(current, ops)
    expect(change.addedNodes.get('n' as NodeId)?.name).toBe('New Rule')
    expect(change.edges.map(item => [item.id, item.kind, item.cascaded])).toEqual([['e3', 'added', false]])
  })

  it('keeps issues on what the proposal touches apart from the rest of the graph', () => {
    const ops = [{ operation: 'updateNode', nodeId: 'b', patch: { name: 'B2' } }] as GraphOperation[]
    const onB = issue('error', { nodeId: 'b' })
    const onC = issue('warning', { nodeId: 'c' })
    const change = describeProposalChange(current, ops, [onB, onC])
    expect(change.nodes[0]!.issues).toEqual([onB])
    expect(change.elsewhere).toEqual([onC])
  })

  it('marks a node whose id the server has yet to mint as provisional', () => {
    const ops = [{ operation: 'addNode', payload: { type: 'rule', name: 'Unnamed', status: 'draft' } }] as GraphOperation[]
    const [added] = describeProposalChange(current, ops).nodes
    expect(added!.provisional).toBe(true)
  })
})

describe('descriptionExcerpt', () => {
  it('previews only the opening paragraph, so a section heading never runs into it', () => {
    const description = 'Records **who** did what.\nAdmins read it.\n\n## Problem\n\nWithout it nothing is traced.'
    expect(descriptionExcerpt(description)).toBe('Records who did what. Admins read it.')
  })
})

describe('changeTarget', () => {
  // An id may itself hold a colon, so only the first one separates the kind.
  it('reads the kind and the id from a change key', () => {
    expect(changeTarget('node:ctx.chat')).toEqual({ kind: 'node', id: 'ctx.chat' })
    expect(changeTarget('edge:a:b')).toEqual({ kind: 'edge', id: 'a:b' })
  })
})
