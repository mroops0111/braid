import type { EdgeTypeId, GraphEdge, GraphNode, NodeTypeId, SourceId } from '@braidhq/schema'
import type { UnitNetworkInput } from '../../../src/index.js'
import { unitRelations } from '@braidhq/schema'
import { makeEdge, makeNode } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { deriveUnitNetwork } from '../../../src/index.js'

// A vocabulary no real ontology uses, so nothing here passes by knowing one.
const NODE_TYPES: UnitNetworkInput['nodeTypes'] = [
  { id: 'area' as NodeTypeId, renderHint: { container: true } },
  { id: 'cluster' as NodeTypeId, renderHint: { expandedUnder: 'area' as NodeTypeId } },
  { id: 'step' as NodeTypeId, renderHint: { expandedUnder: 'cluster' as NodeTypeId } },
  { id: 'role' as NodeTypeId, ubiquitous: true },
]
const EDGE_TYPES: UnitNetworkInput['edgeTypes'] = [
  { id: 'holds' as EdgeTypeId },
  { id: 'has' as EdgeTypeId },
  { id: 'needs' as EdgeTypeId, dependent: 'from' },
  { id: 'feeds' as EdgeTypeId, dependent: 'to' },
  { id: 'by' as EdgeTypeId },
]

const SOURCE = 'docs' as SourceId
const UNITS = [
  { sourceId: SOURCE, path: 'items/1.md', name: 'One' },
  { sourceId: SOURCE, path: 'items/2.md', name: 'Two' },
  { sourceId: SOURCE, path: 'items/3.md', name: 'Three' },
]
const ONE = 'docs:items/1.md'
const TWO = 'docs:items/2.md'
const THREE = 'docs:items/3.md'

function node(id: string, type: string, ...units: string[]): GraphNode {
  return makeNode(id, {
    type: type as NodeTypeId,
    metadata: {
      // References record where they were read, which sits under the source's own folder rather than at the unit path.
      sourceReferences: units.map(unit => ({ sourceId: SOURCE, location: { uri: `mirrors/docs/items/${unit}.md` } })),
    },
  })
}

function edge(id: string, type: string, from: string, to: string): GraphEdge {
  return makeEdge(id, from, to, { type: type as EdgeTypeId })
}

/** Two areas, holding one cluster and two clusters, joined by the hierarchy's own edges. */
function graph(nodes: GraphNode[], edges: GraphEdge[] = []): Pick<UnitNetworkInput, 'nodes' | 'edges'> {
  const skeleton = [node('area.a', 'area'), node('area.b', 'area'), node('cluster.x', 'cluster'), node('cluster.y', 'cluster'), node('cluster.z', 'cluster')]
  const wiring = [
    edge('e.ax', 'holds', 'area.a', 'cluster.x'),
    edge('e.by', 'holds', 'area.b', 'cluster.y'),
    edge('e.bz', 'holds', 'area.b', 'cluster.z'),
  ]
  const ids = new Set(nodes.map(each => each.id))
  return { nodes: [...skeleton.filter(each => !ids.has(each.id)), ...nodes], edges: [...wiring, ...edges] }
}

/** The network with its shares expanded, as a reader of it sees the relations. */
function derive(parts: Pick<UnitNetworkInput, 'nodes' | 'edges'>, links: UnitNetworkInput['links'] = []) {
  const network = deriveUnitNetwork({ units: UNITS, nodeTypes: NODE_TYPES, edgeTypes: EDGE_TYPES, links, ...parts })
  return { ...network, relations: unitRelations(network) }
}

describe('deriveUnitNetwork', () => {
  it('relates two units citing the same node, and names the node', () => {
    const { relations } = derive(graph(
      [node('step.s', 'step', '1', '2')],
      [edge('e.xs', 'has', 'cluster.x', 'step.s')],
    ))
    expect(relations.filter(relation => relation.kind === 'sharedNode')).toEqual([
      { kind: 'sharedNode', from: ONE, to: TWO, directed: false, weight: 1, nodeIds: ['step.s'], edgeIds: [] },
    ])
  })

  it('rolls a cited child up to its group, so a unit citing only the child still joins the group', () => {
    const { relations } = derive(graph(
      [node('cluster.x', 'cluster', '1'), node('step.s', 'step', '2')],
      [edge('e.xs', 'has', 'cluster.x', 'step.s')],
    ))
    expect(relations.map(relation => relation.kind)).toEqual(['sharedGroup'])
    expect(relations[0]).toMatchObject({ from: ONE, to: TWO, nodeIds: ['cluster.x'] })
  })

  it('says once that two units cite the same group, rather than as a shared node and a shared group', () => {
    const { shares } = derive(graph([node('cluster.x', 'cluster', '1', '2')]))
    expect(shares).toEqual([{ kind: 'sharedGroup', nodeId: 'cluster.x', unitKeys: [ONE, TWO] }])
  })

  it('relates nobody through a container or a ubiquitous node, and keeps the container for grouping', () => {
    const { units, relations } = derive(graph(
      [node('area.a', 'area', '1', '2'), node('role.r', 'role', '1', '2')],
    ))
    expect(relations).toEqual([])
    expect(units.find(unit => unit.key === ONE)?.containerIds).toEqual(['area.a'])
  })

  it('lists the container a unit cites most first, so one area can stand for the unit', () => {
    const { units } = derive(graph(
      [node('cluster.x', 'cluster', '1'), node('cluster.y', 'cluster', '1'), node('cluster.z', 'cluster', '1')],
    ))
    expect(units.find(unit => unit.key === ONE)?.containerIds).toEqual(['area.b', 'area.a'])
  })

  it('points a cross-boundary edge from the unit whose change travels to the unit that must be re-checked', () => {
    const { relations } = derive(graph(
      [node('step.s', 'step', '1'), node('step.t', 'step', '2'), node('step.u', 'step', '3')],
      [
        edge('e.xs', 'has', 'cluster.x', 'step.s'),
        edge('e.yt', 'has', 'cluster.y', 'step.t'),
        edge('e.zu', 'has', 'cluster.z', 'step.u'),
        // s relies on t, so changing two means re-checking one.
        edge('e.st', 'needs', 'step.s', 'step.t'),
        // t drives u, so changing two means re-checking three.
        edge('e.tu', 'feeds', 'step.t', 'step.u'),
      ],
    ))
    expect(relations.filter(relation => relation.kind === 'crossEdge')).toEqual([
      { kind: 'crossEdge', from: TWO, to: ONE, directed: true, weight: 1, nodeIds: [], edgeIds: ['e.st'] },
      { kind: 'crossEdge', from: TWO, to: THREE, directed: true, weight: 1, nodeIds: [], edgeIds: ['e.tu'] },
    ])
  })

  it('carries nothing along an edge inside one group, or along an edge type that declares no dependent end', () => {
    const { relations } = derive(graph(
      [node('step.s', 'step', '1'), node('step.t', 'step', '2'), node('step.u', 'step', '3')],
      [
        edge('e.xs', 'has', 'cluster.x', 'step.s'),
        edge('e.xt', 'has', 'cluster.x', 'step.t'),
        edge('e.yu', 'has', 'cluster.y', 'step.u'),
        edge('e.st', 'needs', 'step.s', 'step.t'),
        edge('e.su', 'by', 'step.s', 'step.u'),
      ],
    ))
    expect(relations.filter(relation => relation.kind === 'crossEdge')).toEqual([])
  })

  it('sends a node many units cite as one share rather than one relation per pair', () => {
    const { shares } = derive(graph([node('step.s', 'step', '1', '2', '3')], [edge('e.xs', 'has', 'cluster.x', 'step.s')]))
    expect(shares).toEqual([
      { kind: 'sharedNode', nodeId: 'step.s', unitKeys: [ONE, TWO, THREE] },
      { kind: 'sharedGroup', nodeId: 'cluster.x', unitKeys: [ONE, TWO, THREE] },
    ])
  })

  it('runs an explicit link from the named unit to the one naming it, once per pair, and drops links to itself or to no known unit', () => {
    const { relations } = derive(graph([]), [
      { from: { sourceId: SOURCE, path: 'items/2.md' }, to: { sourceId: SOURCE, path: 'items/1.md' } },
      { from: { sourceId: SOURCE, path: 'items/2.md' }, to: { sourceId: SOURCE, path: 'items/1.md' } },
      { from: { sourceId: SOURCE, path: 'items/2.md' }, to: { sourceId: SOURCE, path: 'items/2.md' } },
      { from: { sourceId: SOURCE, path: 'items/2.md' }, to: { sourceId: SOURCE, path: 'items/9.md' } },
    ])
    expect(relations).toEqual([
      { kind: 'explicitLink', from: ONE, to: TWO, directed: true, weight: 1, nodeIds: [], edgeIds: [] },
    ])
  })

  it('lists every unit, cited or not, with the nodes whose evidence lies in it', () => {
    const { units } = derive(graph([node('step.s', 'step', '1')], [edge('e.xs', 'has', 'cluster.x', 'step.s')]))
    expect(units.map(unit => [unit.key, unit.nodeIds])).toEqual([[ONE, ['step.s']], [TWO, []], [THREE, []]])
  })
})
