import type {
  ExternalReference,
  GraphEdge,
  GraphEdgeMetadata,
  GraphNode,
  GraphNodeMetadata,
  GraphOperation,
  ModelSnapshot,
  ProposalChange,
  ProposalChangeKey,
  ProposalConflict,
  ProposalConflictField,
  ProposalConflictResolution,
  ProposalMergeOutcome,
  ProposalMergeSuggestion,
  SourceReference,
} from '@braidhq/schema'
import { changeKeyOf, foldChange, inApplyOrder } from './ProposalDraft.js'

export interface ProposalMergeInput {
  /** The graph the proposal was written against. The graph as it stands, when that was not recorded. */
  readonly base: ModelSnapshot
  readonly current: ModelSnapshot
  readonly operations: readonly GraphOperation[]
  readonly resolutions?: readonly ProposalConflictResolution[]
  readonly suggestions?: readonly ProposalMergeSuggestion[]
}

export interface ProposalMergeResult {
  /** What applying writes now, each unsettled conflict keeping the graph's value. */
  readonly operations: GraphOperation[]
  readonly outcomes: { key: ProposalChangeKey, outcome: ProposalMergeOutcome }[]
  /** The conflicts no resolution settled. */
  readonly conflicts: ProposalConflict[]
}

/**
 * A proposal's changes, carried from the graph they were written against onto the graph as it stands.
 *
 * A change the graph has not moved under applies as written.
 * One the graph already agrees with is folded in or dropped, evidence lists joined,
 * so two proposals adding the same node both apply.
 * What the graph changed one way and the proposal another is a conflict, per field, for a person to settle.
 * Whatever this cannot judge, such as an edge to a node removed since, is left as written for validation to report.
 */
export function mergeProposal(input: ProposalMergeInput): ProposalMergeResult {
  const base = indexSnapshot(input.base)
  const current = indexSnapshot(input.current)
  const settle = settler(input.resolutions ?? [], input.suggestions ?? [])
  const { keyed, unkeyed } = byTarget(input.operations)
  const merged = [...keyed].map(([key, change]) => mergeChange(key, change, base, current, settle))
  return {
    operations: inApplyOrder<SingularOperation>([...unkeyed, ...merged.flatMap(item => item.changes)]),
    outcomes: merged.map(item => ({ key: item.key, outcome: item.outcome })),
    conflicts: merged.flatMap(item => item.conflicts),
  }
}

// One change to one node or edge, the arms a bulk operation splits into.
type SingularOperation = Extract<GraphOperation, { operation: ProposalChange['operation'] }>

// What one target's change became.
interface TargetMerge {
  readonly key: ProposalChangeKey
  readonly outcome: ProposalMergeOutcome
  readonly changes: readonly ProposalChange[]
  readonly conflicts: readonly ProposalConflict[]
}

interface GraphIndex {
  readonly nodes: ReadonlyMap<string, GraphNode>
  readonly edges: ReadonlyMap<string, GraphEdge>
  readonly edgeList: readonly GraphEdge[]
}

// Picks the value a resolution settles one conflict with, or nothing when it stays open.
type Settler = (conflict: ProposalConflict) => { readonly value: string | null } | undefined

// The fields compared one by one. Metadata is joined rather than compared.
const NODE_FIELDS = ['type', 'name', 'description', 'status'] as const
const EDGE_FIELDS = ['type', 'fromNodeId', 'toNodeId'] as const

function mergeChange(key: ProposalChangeKey, change: ProposalChange, base: GraphIndex, current: GraphIndex, settle: Settler): TargetMerge {
  switch (change.operation) {
    case 'addNode': {
      const held = current.nodes.get(change.payload.id)
      if (!held)
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      const { id, metadata, ...fields } = change.payload
      const merged = mergeFields(key, NODE_FIELDS, held, undefined, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, undefined, joinNodeExtras)
      return finish(key, merged, joined, patch => ({ operation: 'updateNode', nodeId: id, patch }), 'converged')
    }
    case 'updateNode': {
      const held = current.nodes.get(change.nodeId)
      const was = base.nodes.get(change.nodeId)
      if (!held) {
        if (!was)
          return { key, outcome: 'clean', changes: [change], conflicts: [] }
        const restored = restore(was, change.patch)
        return presence(key, null, restored.name, settle, { operation: 'addNode', payload: restored })
      }
      const { metadata, ...fields } = change.patch
      const merged = mergeFields(key, NODE_FIELDS, held, was, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, was?.metadata, joinNodeExtras)
      return finish(key, merged, joined, patch => ({ ...change, patch }), 'clean', change.patch)
    }
    case 'removeNode': {
      const held = current.nodes.get(change.nodeId)
      if (!held)
        return { key, outcome: 'converged', changes: [], conflicts: [] }
      if (sameValue(held, base.nodes.get(change.nodeId)))
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      return presence(key, held.name, null, settle, change)
    }
    case 'addEdge': {
      const held = current.edges.get(change.payload.id) ?? twinOf(change.payload, current)
      if (!held)
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      const { id: _id, metadata, ...fields } = change.payload
      const merged = mergeFields(key, EDGE_FIELDS, held, undefined, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, undefined, noExtras)
      return finish(key, merged, joined, patch => ({ operation: 'updateEdge', edgeId: held.id, patch }), 'converged')
    }
    case 'updateEdge': {
      const held = current.edges.get(change.edgeId)
      const was = base.edges.get(change.edgeId)
      if (!held) {
        if (!was)
          return { key, outcome: 'clean', changes: [change], conflicts: [] }
        const restored = restore(was, change.patch)
        return presence(key, null, edgeLabel(restored), settle, { operation: 'addEdge', payload: restored })
      }
      const { metadata, ...fields } = change.patch
      const merged = mergeFields(key, EDGE_FIELDS, held, was, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, was?.metadata, noExtras)
      return finish(key, merged, joined, patch => ({ ...change, patch }), 'clean', change.patch)
    }
    case 'removeEdge': {
      const held = current.edges.get(change.edgeId)
      if (!held)
        return { key, outcome: 'converged', changes: [], conflicts: [] }
      if (sameValue(held, base.edges.get(change.edgeId)))
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      return presence(key, edgeLabel(held), null, settle, change)
    }
  }
}

interface FieldMerge {
  readonly patch: Record<string, unknown>
  readonly conflicts: ProposalConflict[]
}

/**
 * Each field the change sets, measured against the graph.
 *
 * Already held, it is dropped. Unset in the graph, it is filled.
 * With a base to compare, a field the graph has not moved since takes the change.
 * Any other difference is a conflict, settled by its resolution when there is one.
 */
function mergeFields(
  key: ProposalChangeKey,
  fields: readonly ProposalConflictField[],
  held: object,
  was: object | undefined,
  proposed: object,
  settle: Settler,
): FieldMerge {
  const patch: Record<string, unknown> = {}
  const conflicts: ProposalConflict[] = []
  const heldRecord = held as Record<string, unknown>
  const wasRecord = was as Record<string, unknown> | undefined
  const proposedRecord = proposed as Record<string, unknown>
  for (const field of fields) {
    const next = proposedRecord[field]
    const now = heldRecord[field]
    if (next === undefined || sameValue(next, now))
      continue
    if (now === undefined || (wasRecord && sameValue(now, wasRecord[field]))) {
      patch[field] = next
      continue
    }
    const conflict: ProposalConflict = { key, field, current: String(now), proposed: String(next) }
    const settled = settle(conflict)
    if (!settled)
      conflicts.push(conflict)
    else if (settled.value !== conflict.current)
      patch[field] = settled.value
  }
  return { patch, conflicts }
}

/** A target's merged fields and metadata as one change, with its outcome. */
function finish(
  key: ProposalChangeKey,
  merged: FieldMerge,
  metadata: object | undefined,
  build: (patch: Record<string, unknown>) => ProposalChange,
  unchanged: ProposalMergeOutcome,
  written?: object,
): TargetMerge {
  const patch = metadata ? { ...merged.patch, metadata } : merged.patch
  const changes = Object.keys(patch).length > 0 ? [build(patch)] : []
  if (merged.conflicts.length > 0)
    return { key, outcome: 'conflict', changes, conflicts: merged.conflicts }
  if (changes.length === 0)
    return { key, outcome: 'converged', changes, conflicts: [] }
  const asWritten = unchanged === 'clean' && written !== undefined && sameValue(patch, withoutId(written))
  return { key, outcome: asWritten ? 'clean' : 'merged', changes, conflicts: [] }
}

/**
 * A change to something removed since, or a removal of something changed since.
 * A person keeps the graph or takes the change.
 */
function presence(key: ProposalChangeKey, now: string | null, next: string | null, settle: Settler, change: ProposalChange): TargetMerge {
  const conflict: ProposalConflict = { key, field: 'presence', current: now, proposed: next }
  const settled = settle(conflict)
  if (!settled)
    return { key, outcome: 'conflict', changes: [], conflicts: [conflict] }
  return { key, outcome: 'conflict', changes: settled.value === now ? [] : [change], conflicts: [] }
}

type MetadataExtras = (held: object, proposed: object) => Record<string, unknown>

/**
 * The metadata to write, or nothing when the graph's stands.
 *
 * An update the graph has not moved under writes its metadata as sent, as it always has.
 * Otherwise the two sides' evidence is joined, and the rest of the graph's metadata kept,
 * except that an update's own keys, such as freshly derived drift, still win.
 */
function joinMetadata(
  held: GraphNodeMetadata | GraphEdgeMetadata,
  proposed: GraphNodeMetadata | GraphEdgeMetadata | undefined,
  was: GraphNodeMetadata | GraphEdgeMetadata | undefined,
  extras: MetadataExtras,
): object | undefined {
  if (!proposed)
    return undefined
  const isUpdate = was !== undefined
  if (isUpdate && sameValue(held, was))
    return sameValue(proposed, held) ? undefined : proposed
  const externalReferences = unionBy([...held.externalReferences ?? [], ...proposed.externalReferences ?? []], reference => reference.url)
  const joined = {
    ...held,
    ...(isUpdate ? proposed : {}),
    sourceReferences: unionBy([...held.sourceReferences, ...proposed.sourceReferences], sourceReferenceKey),
    ...(externalReferences.length > 0 ? { externalReferences } : {}),
    ...extras(held, proposed),
  }
  return sameValue(joined, held) ? undefined : joined
}

// A role stays missing only when neither side covers it.
function joinNodeExtras(held: object, proposed: object): Record<string, unknown> {
  const heldRoles = (held as GraphNodeMetadata).missingRoles
  const proposedRoles = (proposed as GraphNodeMetadata).missingRoles
  if (!heldRoles || !proposedRoles)
    return { missingRoles: undefined }
  const both = heldRoles.filter(role => proposedRoles.includes(role))
  return { missingRoles: both.length > 0 ? both : undefined }
}

function noExtras(): Record<string, unknown> {
  return {}
}

/** An edge the graph already holds under another id, of the same type between the same two nodes. */
function twinOf(payload: { type: string, fromNodeId: string, toNodeId: string }, current: GraphIndex): GraphEdge | undefined {
  return current.edgeList.find(edge => edge.type === payload.type && edge.fromNodeId === payload.fromNodeId && edge.toNodeId === payload.toNodeId)
}

function edgeLabel(edge: { type: string, fromNodeId: string, toNodeId: string }): string {
  return `${edge.fromNodeId} ${edge.type} ${edge.toNodeId}`
}

function settler(resolutions: readonly ProposalConflictResolution[], suggestions: readonly ProposalMergeSuggestion[]): Settler {
  return (conflict) => {
    const resolution = resolutions.find(item => item.key === conflict.key && item.field === conflict.field)
    switch (resolution?.take) {
      case undefined:
        return undefined
      case 'current':
        return { value: conflict.current }
      case 'proposed':
        return { value: conflict.proposed }
      case 'suggested': {
        const suggestion = suggestions.find(item => item.key === conflict.key && item.field === conflict.field)
        return suggestion ? { value: suggestion.value } : undefined
      }
    }
  }
}

/**
 * The operations one per target, bulk arms split and repeats folded as a draft folds them.
 * An add with no id cannot meet anything in the graph, so it passes through as written.
 */
function byTarget(operations: readonly GraphOperation[]): { keyed: Map<ProposalChangeKey, ProposalChange>, unkeyed: SingularOperation[] } {
  const keyed = new Map<ProposalChangeKey, ProposalChange>()
  const unkeyed: SingularOperation[] = []
  for (const operation of operations.flatMap(singular)) {
    const change = asChange(operation)
    if (!change) {
      unkeyed.push(operation)
      continue
    }
    const key = changeKeyOf(change)
    const held = keyed.get(key)
    keyed.set(key, held ? foldChange(held, change) : change)
  }
  return { keyed, unkeyed }
}

function singular(operation: GraphOperation): SingularOperation[] {
  switch (operation.operation) {
    case 'addNodes':
      return operation.payloads.map(payload => ({ operation: 'addNode', payload }))
    case 'removeNodes':
      return operation.nodeIds.map(nodeId => ({ operation: 'removeNode', nodeId }))
    case 'updateNodes':
      return operation.updates.map(update => ({ operation: 'updateNode', ...update }))
    case 'addEdges':
      return operation.payloads.map(payload => ({ operation: 'addEdge', payload }))
    case 'removeEdges':
      return operation.edgeIds.map(edgeId => ({ operation: 'removeEdge', edgeId }))
    case 'updateEdges':
      return operation.updates.map(update => ({ operation: 'updateEdge', ...update }))
    default:
      return [operation]
  }
}

function asChange(operation: SingularOperation): ProposalChange | undefined {
  switch (operation.operation) {
    case 'addNode':
    case 'addEdge':
      return operation.payload.id ? operation as ProposalChange : undefined
    case 'updateNode':
    case 'removeNode':
    case 'updateEdge':
    case 'removeEdge':
      return operation
  }
}

function indexSnapshot(snapshot: ModelSnapshot): GraphIndex {
  return {
    nodes: new Map(snapshot.nodes.map(node => [node.id, node])),
    edges: new Map(snapshot.edges.map(edge => [edge.id, edge])),
    edgeList: snapshot.edges,
  }
}

function sourceReferenceKey(reference: SourceReference): string {
  const { uri, startLine, endLine, anchor } = reference.location
  return JSON.stringify([reference.sourceId, uri, startLine, endLine, anchor])
}

function unionBy<T extends SourceReference | ExternalReference>(items: readonly T[], keyOfItem: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const itemKey = keyOfItem(item)
    if (seen.has(itemKey))
      return false
    seen.add(itemKey)
    return true
  })
}

/** What the graph held, with an update's set fields over it, keeping the id it had. */
function restore<T extends { id: string }>(was: T, patch: { [K in keyof T]?: T[K] | undefined }): T {
  const set = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
  return { ...was, ...set, id: was.id }
}

function withoutId(patch: object): object {
  const { id: _id, ...rest } = patch as { id?: unknown }
  return rest
}

/** Equal as data, whatever order object keys were written in, with unset keys ignored. */
function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([entryKey, item]) => [entryKey, canonical(item)]))
  }
  return value
}
