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
  ProposalConflictEvidence,
  ProposalConflictField,
  ProposalConflictResolution,
  ProposalMergeOutcome,
  ProposalMergeSuggestion,
  SourceReference,
} from '@braidhq/schema'
import { changeKeyOf, foldChange, inApplyOrder } from './proposalChange.js'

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
  /** The passages behind both sides of each node or edge with a conflict left open. */
  readonly evidence: ProposalConflictEvidence[]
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
  const touched = new Set([...keyed.values()].flatMap(change => change.operation === 'removeEdge' || change.operation === 'updateEdge' ? [change.edgeId] : []))
  const merged = [...keyed].map(([key, change]) => mergeChange(key, change, base, current, settle, touched))
  return {
    operations: inApplyOrder<SingularOperation>([...unkeyed, ...merged.flatMap(item => item.changes)]),
    outcomes: merged.map(item => ({ key: item.key, outcome: item.outcome })),
    conflicts: merged.flatMap(item => item.conflicts),
    evidence: merged.filter(item => item.conflicts.length > 0).map(item => evidenceOf(item.key, keyed.get(item.key)!, base, current)),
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
// An added node's status is where a new node starts, which says nothing about one the graph already holds.
const NODE_FIELDS = ['type', 'name', 'description', 'status'] as const
const ADDED_NODE_FIELDS = ['type', 'name', 'description'] as const
const EDGE_FIELDS = ['type', 'fromNodeId', 'toNodeId'] as const

// Metadata keys that list evidence, merged item by item rather than replaced, each with what identifies an item.
// `sourceReferences` is always present on a node or edge, and the others are left unset when empty.
// A missing role is a gap rather than evidence, so when both sides added the target it stays only where both lack it.
interface EvidenceList { readonly identify: (item: never) => string, readonly optional: boolean, readonly gap: boolean }
const EVIDENCE_LISTS: Readonly<Record<string, EvidenceList>> = {
  sourceReferences: { identify: sourceReferenceKey as (item: never) => string, optional: false, gap: false },
  externalReferences: { identify: ((reference: ExternalReference) => reference.url) as (item: never) => string, optional: true, gap: false },
  missingRoles: { identify: ((role: string) => role) as (item: never) => string, optional: true, gap: true },
}

/**
 * One target's change against the graph.
 *
 * An update or removal is measured against the target as it was at the base.
 * A target the base lacks, added since by someone else, is measured against the graph as it stands,
 * since that is the newest the writer could have read.
 * `touched` is the edges the proposal itself removes or changes, which an added edge never folds onto.
 */
function mergeChange(key: ProposalChangeKey, change: ProposalChange, base: GraphIndex, current: GraphIndex, settle: Settler, touched: ReadonlySet<string>): TargetMerge {
  switch (change.operation) {
    case 'addNode': {
      const held = current.nodes.get(change.payload.id)
      if (!held)
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      const { id, metadata, ...fields } = change.payload
      const merged = mergeFields(key, ADDED_NODE_FIELDS, held, undefined, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, undefined)
      return finish(key, merged, joined, patch => ({ operation: 'updateNode', nodeId: id, patch }))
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
      const baseline = was ?? held
      const { metadata, ...fields } = change.patch
      const merged = mergeFields(key, NODE_FIELDS, held, baseline, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, baseline.metadata)
      return finish(key, merged, joined, patch => ({ ...change, patch }), change.patch)
    }
    case 'removeNode': {
      const held = current.nodes.get(change.nodeId)
      if (!held)
        return { key, outcome: 'converged', changes: [], conflicts: [] }
      if (sameValue(held, base.nodes.get(change.nodeId) ?? held))
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      return presence(key, held.name, null, settle, change)
    }
    case 'addEdge': {
      const held = current.edges.get(change.payload.id) ?? twinOf(change.payload, current, touched)
      if (!held)
        return { key, outcome: 'clean', changes: [change], conflicts: [] }
      const { id: _id, metadata, ...fields } = change.payload
      const merged = mergeFields(key, EDGE_FIELDS, held, undefined, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, undefined)
      return finish(key, merged, joined, patch => ({ operation: 'updateEdge', edgeId: held.id, patch }))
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
      const baseline = was ?? held
      const { metadata, ...fields } = change.patch
      const merged = mergeFields(key, EDGE_FIELDS, held, baseline, fields, settle)
      const joined = joinMetadata(held.metadata, metadata, baseline.metadata)
      return finish(key, merged, joined, patch => ({ ...change, patch }), change.patch)
    }
    case 'removeEdge': {
      const held = current.edges.get(change.edgeId)
      if (!held)
        return { key, outcome: 'converged', changes: [], conflicts: [] }
      if (sameValue(held, base.edges.get(change.edgeId) ?? held))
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
 * Already held, or left as the base had it, it is dropped. Unset in the graph, it is filled.
 * A field the graph has not moved since the base takes the change.
 * With no base, both sides added the target, so any other difference is a conflict,
 * settled by its resolution when there is one.
 */
function mergeFields(
  key: ProposalChangeKey,
  fields: readonly ProposalConflictField[],
  held: object,
  baseline: object | undefined,
  proposed: object,
  settle: Settler,
): FieldMerge {
  const patch: Record<string, unknown> = {}
  const conflicts: ProposalConflict[] = []
  const heldRecord = held as Record<string, unknown>
  const baseRecord = baseline as Record<string, unknown> | undefined
  const proposedRecord = proposed as Record<string, unknown>
  for (const field of fields) {
    const next = proposedRecord[field]
    const now = heldRecord[field]
    if (next === undefined || sameValue(next, now) || (baseRecord && sameValue(next, baseRecord[field])))
      continue
    if (now === undefined || (baseRecord && sameValue(now, baseRecord[field]))) {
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

/**
 * A target's merged fields and metadata as one change, with its outcome.
 * `written` is the update as the proposal wrote it, so one the merge left alone reads as clean.
 */
function finish(
  key: ProposalChangeKey,
  merged: FieldMerge,
  metadata: object | undefined,
  build: (patch: Record<string, unknown>) => ProposalChange,
  written?: object,
): TargetMerge {
  const patch = metadata ? { ...merged.patch, metadata } : merged.patch
  const changes = Object.keys(patch).length > 0 ? [build(patch)] : []
  if (merged.conflicts.length > 0)
    return { key, outcome: 'conflict', changes, conflicts: merged.conflicts }
  if (changes.length === 0)
    return { key, outcome: 'converged', changes, conflicts: [] }
  const asWritten = written !== undefined && sameValue(patch, withoutId(written))
  return { key, outcome: asWritten ? 'clean' : 'merged', changes, conflicts: [] }
}

/** A change to something removed since, or a removal of something changed since. A person keeps the graph or takes the change. */
function presence(key: ProposalChangeKey, now: string | null, next: string | null, settle: Settler, change: ProposalChange): TargetMerge {
  const conflict: ProposalConflict = { key, field: 'presence', current: now, proposed: next }
  const settled = settle(conflict)
  if (!settled)
    return { key, outcome: 'conflict', changes: [], conflicts: [conflict] }
  return settled.value === now
    ? { key, outcome: 'converged', changes: [], conflicts: [] }
    : { key, outcome: 'merged', changes: [change], conflicts: [] }
}

/**
 * The metadata to write, or nothing when the graph's stands.
 *
 * An update the graph has not moved under writes its metadata as sent, as it always has.
 * Otherwise each key is merged three ways against the base: a key the update left as the base had it keeps the graph's value,
 * and an evidence list keeps what the graph added and drops only what the update removed.
 * With no base, both sides added the target: evidence lists are joined, a role stays missing only when neither side covers it,
 * and the rest of the graph's metadata stands.
 */
function joinMetadata(
  held: GraphNodeMetadata | GraphEdgeMetadata,
  proposed: GraphNodeMetadata | GraphEdgeMetadata | undefined,
  baseline: GraphNodeMetadata | GraphEdgeMetadata | undefined,
): object | undefined {
  if (!proposed)
    return undefined
  if (baseline && sameValue(held, baseline))
    return sameValue(proposed, held) ? undefined : proposed
  const heldRecord = held as Record<string, unknown>
  const proposedRecord = proposed as Record<string, unknown>
  const baseRecord = baseline as Record<string, unknown> | undefined
  const joined: Record<string, unknown> = {}
  for (const metadataKey of new Set([...Object.keys(heldRecord), ...Object.keys(proposedRecord)])) {
    const list = EVIDENCE_LISTS[metadataKey]
    const value = list
      ? mergeList(list, heldRecord[metadataKey], proposedRecord[metadataKey], baseRecord ? baseRecord[metadataKey] ?? [] : undefined)
      : baseRecord && !sameValue(proposedRecord[metadataKey], baseRecord[metadataKey]) ? proposedRecord[metadataKey] : heldRecord[metadataKey]
    if (value !== undefined)
      joined[metadataKey] = value
  }
  return sameValue(joined, held) ? undefined : joined
}

/**
 * One evidence list merged item by item.
 *
 * Against a base, the graph's items stay except those the update removed, and the update's new items are added.
 * With no base, both lists are joined, except a gap, which stays only where both sides have it.
 */
function mergeList(list: EvidenceList, held: unknown, proposed: unknown, baseline: unknown): unknown[] | undefined {
  const heldItems = (held ?? []) as never[]
  const proposedItems = (proposed ?? []) as never[]
  const proposedIds = new Set(proposedItems.map(list.identify))
  let items: never[]
  if (baseline !== undefined) {
    const baseIds = new Set((baseline as never[]).map(list.identify))
    items = [...heldItems.filter(item => !baseIds.has(list.identify(item)) || proposedIds.has(list.identify(item))), ...proposedItems.filter(item => !baseIds.has(list.identify(item)))]
  }
  else {
    items = list.gap ? heldItems.filter(item => proposedIds.has(list.identify(item))) : [...heldItems, ...proposedItems]
  }
  const unique = [...new Map(items.map(item => [list.identify(item), item])).values()]
  return unique.length === 0 && list.optional ? undefined : unique
}

/** The passages behind the graph's side and the proposal's side of one target. The proposal's side falls back to what it would keep. */
function evidenceOf(key: ProposalChangeKey, change: ProposalChange, base: GraphIndex, current: GraphIndex): ProposalConflictEvidence {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
  const held = kind === 'node' ? current.nodes.get(id) : current.edges.get(id)
  const was = kind === 'node' ? base.nodes.get(id) : base.edges.get(id)
  const written = 'payload' in change ? change.payload.metadata : 'patch' in change ? change.patch.metadata : undefined
  return {
    key,
    current: held?.metadata.sourceReferences ?? [],
    proposed: written?.sourceReferences ?? was?.metadata.sourceReferences ?? held?.metadata.sourceReferences ?? [],
  }
}

/** An edge the graph already holds under another id, of the same type between the same two nodes, that the proposal itself leaves alone. */
function twinOf(payload: { type: string, fromNodeId: string, toNodeId: string }, current: GraphIndex, touched: ReadonlySet<string>): GraphEdge | undefined {
  return current.edgeList.find(edge => !touched.has(edge.id) && edge.type === payload.type && edge.fromNodeId === payload.fromNodeId && edge.toNodeId === payload.toNodeId)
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
