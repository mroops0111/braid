import type {
  ChangeKind,
  EdgeId,
  EdgeTypeId,
  GraphEdge,
  GraphNode,
  GraphOperation,
  ModelSnapshot,
  NodeId,
  NodeStatus,
  NodeTypeId,
  ValidationIssue,
} from '@braidhq/schema'
import { previewProposal } from '@braidhq/schema'

/**
 * One field of a node or edge, as it reads before and after the proposal.
 *
 * Text and the few enumerated fields are shown whole on both sides.
 * Lists of evidence are shown as what joins and what leaves,
 * since a reviewer checking a new citation should not have to spot it among the twelve that stay.
 */
export type FieldChange =
  | { field: 'name' | 'description', kind: 'text', before: string | undefined, after: string | undefined }
  | { field: 'status', kind: 'status', before: NodeStatus | undefined, after: NodeStatus | undefined }
  | { field: 'type', kind: 'nodeType', before: NodeTypeId | undefined, after: NodeTypeId | undefined }
  | { field: 'edgeType', kind: 'edgeType', before: EdgeTypeId | undefined, after: EdgeTypeId | undefined }
  | { field: 'fromNodeId' | 'toNodeId', kind: 'node', before: NodeId | undefined, after: NodeId | undefined }
  | { field: ListField, kind: 'list', added: readonly string[], removed: readonly string[] }

/** The metadata lists a reviewer reads, each named by its key in `GraphNodeMetadata`. */
export type ListField = 'sourceReferences' | 'driftIssues' | 'missingRoles' | 'externalReferences' | 'acknowledgedDrifts'

const LIST_FIELDS: readonly ListField[] = ['sourceReferences', 'driftIssues', 'missingRoles', 'externalReferences', 'acknowledgedDrifts']

export interface NodeChange {
  target: 'node'
  kind: ChangeKind
  id: NodeId
  /** True when the id is a placeholder the server replaces on apply, so nothing can look it up yet. */
  provisional: boolean
  /** The node as it reads after the change, or as it read before for a removal. */
  node: GraphNode
  fields: readonly FieldChange[]
  issues: readonly ValidationIssue[]
}

export interface EdgeChange {
  target: 'edge'
  kind: ChangeKind
  id: EdgeId
  provisional: boolean
  edge: GraphEdge
  fields: readonly FieldChange[]
  /**
   * Removed only because a node at one end is removed.
   * Nothing in the proposal names it, so a reviewer would otherwise never learn it goes.
   */
  cascaded: boolean
  issues: readonly ValidationIssue[]
}

export interface ProposalChange {
  nodes: readonly NodeChange[]
  edges: readonly EdgeChange[]
  /**
   * Validation runs over the whole graph as it would stand, so most of what it reports is already there.
   * Those are kept apart, so the issues this proposal brings are not lost among them.
   */
  elsewhere: readonly ValidationIssue[]
  /** Nodes the proposal adds, by id, so an edge to one can name it before it exists. */
  addedNodes: ReadonlyMap<NodeId, GraphNode>
}

const PROVISIONAL_PREFIX = 'preview:'

/**
 * What a proposal does to the graph, read against the graph as it stands.
 *
 * Diffed from the projected snapshot rather than read off the operations,
 * so an edge that goes because its node goes is listed, and a patch that changes nothing is not.
 * An update that only rewrites drift still counts, which the snapshot diff alone would miss.
 */
export function describeProposalChange(
  current: ModelSnapshot,
  operations: readonly GraphOperation[],
  issues: readonly ValidationIssue[] = [],
): ProposalChange {
  const { snapshot: next, diff } = previewProposal(current, operations)
  const before = { nodes: byId(current.nodes), edges: byId(current.edges) }
  const after = { nodes: byId(next.nodes), edges: byId(next.edges) }
  const named = namedTargets(operations)

  const nodeKinds = new Map(diff.nodes)
  for (const id of named.updatedNodes) {
    if (!nodeKinds.has(id) && before.nodes.has(id) && after.nodes.has(id))
      nodeKinds.set(id, 'updated')
  }
  const edgeKinds = new Map(diff.edges)
  for (const id of named.updatedEdges) {
    if (!edgeKinds.has(id) && before.edges.has(id) && after.edges.has(id))
      edgeKinds.set(id, 'updated')
  }

  const issuesByNode = new Map<string, ValidationIssue[]>()
  const issuesByEdge = new Map<string, ValidationIssue[]>()
  const elsewhere: ValidationIssue[] = []
  for (const issue of issues) {
    if (issue.edgeId && edgeKinds.has(issue.edgeId))
      push(issuesByEdge, issue.edgeId, issue)
    else if (issue.nodeId && nodeKinds.has(issue.nodeId))
      push(issuesByNode, issue.nodeId, issue)
    else
      elsewhere.push(issue)
  }

  const nodes: NodeChange[] = []
  for (const [id, kind] of nodeKinds) {
    const was = before.nodes.get(id)
    const now = after.nodes.get(id)
    const node = kind === 'removed' ? was : now
    if (!node)
      continue
    nodes.push({
      target: 'node',
      kind,
      id,
      provisional: id.startsWith(PROVISIONAL_PREFIX),
      node,
      fields: kind === 'updated' && was && now ? nodeFieldChanges(was, now) : [],
      issues: issuesByNode.get(id) ?? [],
    })
  }

  const edges: EdgeChange[] = []
  for (const [id, kind] of edgeKinds) {
    const was = before.edges.get(id)
    const now = after.edges.get(id)
    const edge = kind === 'removed' ? was : now
    if (!edge)
      continue
    edges.push({
      target: 'edge',
      kind,
      id,
      provisional: id.startsWith(PROVISIONAL_PREFIX),
      edge,
      fields: kind === 'updated' && was && now ? edgeFieldChanges(was, now) : [],
      cascaded: kind === 'removed' && !named.removedEdges.has(id),
      issues: issuesByEdge.get(id) ?? [],
    })
  }

  const addedNodes = new Map<NodeId, GraphNode>()
  for (const change of nodes) {
    if (change.kind === 'added')
      addedNodes.set(change.id, change.node)
  }

  return { nodes, edges, elsewhere, addedNodes }
}

export function nodeFieldChanges(was: GraphNode, now: GraphNode): FieldChange[] {
  const out: FieldChange[] = []
  if (was.name !== now.name)
    out.push({ field: 'name', kind: 'text', before: was.name, after: now.name })
  if (was.type !== now.type)
    out.push({ field: 'type', kind: 'nodeType', before: was.type, after: now.type })
  if (was.status !== now.status)
    out.push({ field: 'status', kind: 'status', before: was.status, after: now.status })
  if ((was.description ?? '') !== (now.description ?? ''))
    out.push({ field: 'description', kind: 'text', before: was.description, after: now.description })
  for (const field of LIST_FIELDS) {
    const change = listChange(field, listOf(was.metadata, field), listOf(now.metadata, field))
    if (change)
      out.push(change)
  }
  return out
}

export function edgeFieldChanges(was: GraphEdge, now: GraphEdge): FieldChange[] {
  const out: FieldChange[] = []
  if (was.type !== now.type)
    out.push({ field: 'edgeType', kind: 'edgeType', before: was.type, after: now.type })
  if (was.fromNodeId !== now.fromNodeId)
    out.push({ field: 'fromNodeId', kind: 'node', before: was.fromNodeId, after: now.fromNodeId })
  if (was.toNodeId !== now.toNodeId)
    out.push({ field: 'toNodeId', kind: 'node', before: was.toNodeId, after: now.toNodeId })
  for (const field of ['sourceReferences', 'externalReferences'] as const) {
    const change = listChange(field, listOf(was.metadata, field), listOf(now.metadata, field))
    if (change)
      out.push(change)
  }
  return out
}

/**
 * Each entry of a metadata list as one line a reviewer can read,
 * a passage as its source and location, a drift as its description, a link as its label.
 */
function listOf(metadata: GraphNode['metadata'] | GraphEdge['metadata'], field: ListField): string[] {
  const record = metadata as Partial<GraphNode['metadata']>
  switch (field) {
    case 'sourceReferences':
      return (record.sourceReferences ?? []).map(ref => `${ref.sourceId} · ${formatLines(ref.location.uri, ref.location.startLine, ref.location.endLine)}`)
    case 'driftIssues':
      return (record.driftIssues ?? []).map(drift => drift.description)
    case 'missingRoles':
      return [...(record.missingRoles ?? [])]
    case 'externalReferences':
      return (record.externalReferences ?? []).map(ref => ref.label ?? ref.url)
    case 'acknowledgedDrifts':
      return [...(record.acknowledgedDrifts ?? [])]
    default: {
      const exhaustive: never = field
      throw new Error(`Unhandled list field: ${String(exhaustive)}`)
    }
  }
}

function listChange(field: ListField, was: readonly string[], now: readonly string[]): FieldChange | null {
  const wasSet = new Set(was)
  const nowSet = new Set(now)
  const added = now.filter(item => !wasSet.has(item))
  const removed = was.filter(item => !nowSet.has(item))
  if (added.length === 0 && removed.length === 0)
    return null
  return { field, kind: 'list', added, removed }
}

export function formatLines(uri: string, startLine?: number, endLine?: number): string {
  if (startLine === undefined)
    return uri
  if (endLine === undefined || endLine === startLine)
    return `${uri}:${startLine}`
  return `${uri}:${startLine}-${endLine}`
}

/** The targets the operations name outright, as against those the diff infers. */
function namedTargets(operations: readonly GraphOperation[]): {
  updatedNodes: Set<NodeId>
  updatedEdges: Set<EdgeId>
  removedEdges: Set<EdgeId>
} {
  const updatedNodes = new Set<NodeId>()
  const updatedEdges = new Set<EdgeId>()
  const removedEdges = new Set<EdgeId>()
  for (const op of operations) {
    switch (op.operation) {
      case 'updateNode':
        updatedNodes.add(op.nodeId)
        break
      case 'updateNodes':
        for (const update of op.updates) updatedNodes.add(update.nodeId)
        break
      case 'updateEdge':
        updatedEdges.add(op.edgeId)
        break
      case 'updateEdges':
        for (const update of op.updates) updatedEdges.add(update.edgeId)
        break
      case 'removeEdge':
        removedEdges.add(op.edgeId)
        break
      case 'removeEdges':
        for (const id of op.edgeIds) removedEdges.add(id)
        break
      case 'addNode':
      case 'addNodes':
      case 'removeNode':
      case 'removeNodes':
      case 'addEdge':
      case 'addEdges':
        break
      default: {
        const exhaustive: never = op
        throw new Error(`Unhandled operation: ${JSON.stringify(exhaustive)}`)
      }
    }
  }
  return { updatedNodes, updatedEdges, removedEdges }
}

function byId<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  return new Map(items.map(item => [item.id, item]))
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list)
    list.push(value)
  else
    map.set(key, [value])
}

/**
 * A description's opening paragraph as plain text, for a one- or two-line preview.
 * Only the opening paragraph says what the node is, so the sections after it never run into the preview.
 */
export function descriptionExcerpt(markdown: string): string {
  const opening = markdown.trim().split(/\n\s*\n/)[0] ?? ''
  return opening.replace(/[*`#>]+/g, '').replace(/\s+/g, ' ').trim()
}

/** The node or edge a change key names, read from its `node:<id>` or `edge:<id>` form. */
export function changeTarget(key: string): { kind: 'node' | 'edge', id: string } {
  const at = key.indexOf(':')
  return { kind: key.slice(0, at) === 'edge' ? 'edge' : 'node', id: key.slice(at + 1) }
}
