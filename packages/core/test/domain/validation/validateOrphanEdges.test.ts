import type { EdgeId, EdgeTypeId, ModelSnapshot, NodeId, NodeStatus, NodeTypeId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { orphanEdgesIntroduced, validateOrphanEdges } from '../../../src/domain/validation/validateOrphanEdges.js'

const aggregate = 'aggregate' as NodeTypeId
const draft = 'draft' as NodeStatus
const contains = 'contains' as EdgeTypeId

function snapshot(nodes: ModelSnapshot['nodes'], edges: ModelSnapshot['edges']): ModelSnapshot {
  return { nodes, edges }
}

describe('validateOrphanEdges', () => {
  it('passes when every edge endpoint exists', () => {
    const issues = validateOrphanEdges(snapshot(
      [
        { id: 'a' as NodeId, type: aggregate, name: 'A', status: draft, metadata: { sourceReferences: [] } },
        { id: 'b' as NodeId, type: aggregate, name: 'B', status: draft, metadata: { sourceReferences: [] } },
      ],
      [{ id: 'e1' as EdgeId, type: contains, fromNodeId: 'a' as NodeId, toNodeId: 'b' as NodeId, metadata: { sourceReferences: [] } }],
    ))
    expect(issues).toEqual([])
  })

  it('emits error when source node is missing', () => {
    const issues = validateOrphanEdges(snapshot(
      [{ id: 'b' as NodeId, type: aggregate, name: 'B', status: draft, metadata: { sourceReferences: [] } }],
      [{ id: 'e1' as EdgeId, type: contains, fromNodeId: 'ghost' as NodeId, toNodeId: 'b' as NodeId, metadata: { sourceReferences: [] } }],
    ))
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ code: 'edge.dangling-source', edgeId: 'e1' })
  })

  it('emits error when target node is missing', () => {
    const issues = validateOrphanEdges(snapshot(
      [{ id: 'a' as NodeId, type: aggregate, name: 'A', status: draft, metadata: { sourceReferences: [] } }],
      [{ id: 'e1' as EdgeId, type: contains, fromNodeId: 'a' as NodeId, toNodeId: 'ghost' as NodeId, metadata: { sourceReferences: [] } }],
    ))
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ code: 'edge.dangling-target', edgeId: 'e1' })
  })

  it('emits both when both endpoints are missing', () => {
    const issues = validateOrphanEdges(snapshot(
      [],
      [{ id: 'e1' as EdgeId, type: contains, fromNodeId: 'x' as NodeId, toNodeId: 'y' as NodeId, metadata: { sourceReferences: [] } }],
    ))
    expect(issues.map(i => i.code).sort()).toEqual(['edge.dangling-source', 'edge.dangling-target'])
  })
})

describe('orphanEdgesIntroduced', () => {
  const node = { id: 'a' as NodeId, type: aggregate, name: 'A', status: draft, metadata: { sourceReferences: [] } }
  const edge = (id: string, to: string) => ({ id: id as EdgeId, type: contains, fromNodeId: 'a' as NodeId, toNodeId: to as NodeId, metadata: { sourceReferences: [] } })
  const before = snapshot([node], [edge('e-old', 'gone')])

  it('leaves out an orphan the graph already held as it was', () => {
    expect(orphanEdgesIntroduced(before, snapshot([node], [edge('e-old', 'gone')]))).toEqual([])
  })

  it('names an orphan the graph did not hold', () => {
    const after = snapshot([node], [edge('e-old', 'gone'), edge('e-new', 'missing')])
    expect(orphanEdgesIntroduced(before, after).map(issue => issue.edgeId)).toEqual(['e-new'])
  })

  // The issue's code and edge match, so only the missing node tells the two apart.
  it('names a held orphan pointed at another missing node', () => {
    const after = snapshot([node], [edge('e-old', 'elsewhere')])
    expect(orphanEdgesIntroduced(before, after)).toEqual([expect.objectContaining({ code: 'edge.dangling-target', edgeId: 'e-old' })])
  })
})
