import type {
  EdgeId,
  GraphOperation,
  NodeId,
  ProposalChange,
  ProposalChangeKey,
  ProposalCreate,
  ProposalDraftCreate,
  ProposalDraft as ProposalDraftData,
  ProposalDraftPatch,
  ProposalId,
  SkillRunId,
  UserId,
  ValidationCode,
  ValidationIssue,
  WorkspaceId,
} from '@braidhq/schema'
import { ValidationError } from '../errors.js'

/**
 * Who is writing a draft.
 *
 * A run owns the drafts it opens, and acts for the person who started it.
 * A person with no run owns their own.
 * Either way `userId` is who the proposal is filed by.
 */
export type DraftAuthor
  = | { readonly kind: 'run', readonly runId: SkillRunId, readonly userId: UserId }
    | { readonly kind: 'person', readonly userId: UserId }

/** What a proposal is filed with, taken from a finished draft. */
export type DraftSubmission = Omit<ProposalCreate, 'workspaceId'> & { readonly id: ProposalId, readonly submitterId: UserId }

// The order operations are applied in. Additions come before what needs them, and node removals last.
const OPERATION_RANK: Record<ProposalChange['operation'], number> = {
  removeEdge: 0,
  addNode: 1,
  updateNode: 2,
  addEdge: 3,
  updateEdge: 4,
  removeNode: 5,
}

/** Whether two authors own the same drafts, which is the same run, or the same person writing without one. */
export function sameDraftOwner(left: DraftAuthor, right: DraftAuthor): boolean {
  switch (left.kind) {
    case 'run':
      return right.kind === 'run' && right.runId === left.runId
    case 'person':
      return right.kind === 'person' && right.userId === left.userId
  }
}

/** The run behind an author, when there is one. */
export function runOf(author: DraftAuthor): SkillRunId | undefined {
  return author.kind === 'run' ? author.runId : undefined
}

/** The key a change on this node or edge is held under. */
export function changeKey(target: { readonly nodeId: NodeId } | { readonly edgeId: EdgeId }): ProposalChangeKey {
  return ('nodeId' in target ? `node:${target.nodeId}` : `edge:${target.edgeId}`) as ProposalChangeKey
}

/**
 * A proposal still being written, held as one change per node or edge.
 *
 * Keying by target is what lets a caller correct one node by sending that node again, rather than the whole list.
 * Every write returns a new draft, so a refused write leaves the stored one as it was.
 */
export class ProposalDraft {
  private constructor(
    readonly id: ProposalId,
    readonly workspaceId: WorkspaceId,
    readonly author: DraftAuthor,
    private readonly fields: ProposalDraftCreate,
    private readonly changes: ReadonlyMap<ProposalChangeKey, ProposalChange>,
  ) {}

  /** A run is known by its credential, so only a person writing without one names the skill. */
  static open(input: { id: ProposalId, workspaceId: WorkspaceId, author: DraftAuthor, fields: ProposalDraftCreate }): ProposalDraft {
    if (input.author.kind === 'person' && !input.fields.generatedBy)
      throw new ValidationError('A draft opened without a run must name the skill it stands for in `generatedBy`.')
    return new ProposalDraft(input.id, input.workspaceId, input.author, input.fields, new Map())
  }

  get changeCount(): number { return this.changes.size }

  isOwnedBy(caller: DraftAuthor): boolean {
    return sameDraftOwner(this.author, caller)
  }

  update(patch: ProposalDraftPatch): ProposalDraft {
    return this.with({ ...this.fields, ...setFields(patch) }, this.changes)
  }

  /**
   * Puts the changes in, and gives the key each is held under.
   *
   * An update to a target the draft already changes is folded into that change, as applying both in turn would.
   * Any other change replaces what was held, so a caller corrects a node by sending it again.
   */
  put(changes: readonly ProposalChange[]): { draft: ProposalDraft, keys: ProposalChangeKey[] } {
    const keys = changes.map(change => keyOf(requireId(change)))
    const repeated = keys.filter((key, index) => keys.indexOf(key) !== index)
    if (repeated.length > 0)
      throw new ValidationError(`One call changes ${[...new Set(repeated)].join(', ')} more than once. Send one change per node or edge.`)
    const next = new Map(this.changes)
    changes.forEach((change, index) => {
      const key = keys[index]!
      const held = next.get(key)
      next.set(key, held ? fold(held, change) : change)
    })
    return { draft: this.with(this.fields, next), keys }
  }

  drop(keys: readonly ProposalChangeKey[]): ProposalDraft {
    const missing = keys.filter(key => !this.changes.has(key))
    if (missing.length > 0)
      throw new ValidationError(`Draft "${this.id}" holds no change for ${missing.join(', ')}.`)
    const next = new Map(this.changes)
    for (const key of keys)
      next.delete(key)
    return this.with(this.fields, next)
  }

  /**
   * Edges the draft adds or changes that end at a node it removes.
   *
   * Removing a node takes its edges with it, so such an edge would be dropped without a word rather than filed.
   */
  integrityIssues(): ValidationIssue[] {
    const held = [...this.changes.values()]
    const removed = new Set(held.flatMap(change => change.operation === 'removeNode' ? [change.nodeId] : []))
    return held.flatMap((change) => {
      const edgeId = edgeIdOf(change)
      const gone = endsOf(change).filter(end => removed.has(end))
      if (!edgeId || gone.length === 0)
        return []
      return [{
        code: 'draft.edge-to-removed-node' as ValidationCode,
        severity: 'error' as const,
        message: `Edge "${edgeId}" ends at ${gone.map(id => `"${id}"`).join(', ')}, which this draft removes.`,
        edgeId,
      }]
    })
  }

  /**
   * The changes as operations, in an order the graph can apply in one pass.
   *
   * Nodes are added before the edges that need them, and an edge is changed before a node it leaves is removed.
   * The rank is a record over every kind, so a new kind of change cannot be added without being placed.
   */
  toOperations(): GraphOperation[] {
    return [...this.changes.values()].sort((left, right) => OPERATION_RANK[left.operation] - OPERATION_RANK[right.operation])
  }

  /** What the proposal is filed with. A draft with no changes has nothing to file. */
  toSubmission(): DraftSubmission {
    if (this.changes.size === 0)
      throw new ValidationError(`Draft "${this.id}" holds no changes, so there is nothing to submit.`)
    const skillRunId = runOf(this.author)
    return {
      id: this.id,
      ...this.fields,
      operations: this.toOperations(),
      submitterId: this.author.userId,
      ...(skillRunId ? { skillRunId } : {}),
    }
  }

  toData(): ProposalDraftData {
    return {
      id: this.id,
      workspaceId: this.workspaceId,
      ...this.fields,
      changes: [...this.changes].map(([key, change]) => ({ key, change })),
    }
  }

  private with(fields: ProposalDraftCreate, changes: ReadonlyMap<ProposalChangeKey, ProposalChange>): ProposalDraft {
    return new ProposalDraft(this.id, this.workspaceId, this.author, fields, changes)
  }
}

/** An addition must name its own id, so sending it again replaces it rather than adding a second. */
function requireId(change: ProposalChange): ProposalChange {
  switch (change.operation) {
    case 'addNode':
    case 'addEdge':
      if (change.payload.id === undefined)
        throw new ValidationError(`Every ${change.operation} in a draft carries its own \`id\`, so a later change or drop can name it.`)
      return change
    case 'updateNode':
    case 'removeNode':
    case 'updateEdge':
    case 'removeEdge':
      return change
  }
}

/** Called only after `requireId`, so an addition always carries its id. */
function keyOf(change: ProposalChange): ProposalChangeKey {
  switch (change.operation) {
    case 'addNode':
      return changeKey({ nodeId: change.payload.id! })
    case 'updateNode':
    case 'removeNode':
      return changeKey({ nodeId: change.nodeId })
    case 'addEdge':
      return changeKey({ edgeId: change.payload.id! })
    case 'updateEdge':
    case 'removeEdge':
      return changeKey({ edgeId: change.edgeId })
  }
}

/**
 * The change that results from putting `next` where `held` already stands for the same target.
 *
 * An update is applied on top of what is held, the way the graph would apply the two in turn.
 * Updating something the draft removes contradicts the draft, so it is refused.
 */
function fold(held: ProposalChange, next: ProposalChange): ProposalChange {
  switch (next.operation) {
    case 'updateNode':
      if (held.operation === 'addNode')
        return { ...held, payload: { ...held.payload, ...setFields(withoutId(next.patch)) } }
      if (held.operation === 'updateNode')
        return { ...held, patch: { ...held.patch, ...setFields(next.patch) } }
      throw new ValidationError(`The draft removes node "${next.nodeId}", so it cannot also update it. Drop the removal first.`)
    case 'updateEdge':
      if (held.operation === 'addEdge')
        return { ...held, payload: { ...held.payload, ...setFields(withoutId(next.patch)) } }
      if (held.operation === 'updateEdge')
        return { ...held, patch: { ...held.patch, ...setFields(next.patch) } }
      throw new ValidationError(`The draft removes edge "${next.edgeId}", so it cannot also update it. Drop the removal first.`)
    case 'addNode':
    case 'removeNode':
    case 'addEdge':
    case 'removeEdge':
      return next
  }
}

function withoutId<T extends { id?: unknown }>(patch: T): Omit<T, 'id'> {
  const { id: _id, ...rest } = patch
  return rest
}

/** The nodes an edge change leaves pointing at, which is none for any other kind. */
function endsOf(change: ProposalChange): NodeId[] {
  switch (change.operation) {
    case 'addEdge':
      return [change.payload.fromNodeId, change.payload.toNodeId]
    case 'updateEdge':
      return [change.patch.fromNodeId, change.patch.toNodeId].filter((end): end is NodeId => end !== undefined)
    case 'addNode':
    case 'updateNode':
    case 'removeNode':
    case 'removeEdge':
      return []
  }
}

function edgeIdOf(change: ProposalChange): EdgeId | undefined {
  switch (change.operation) {
    case 'addEdge':
      return change.payload.id
    case 'updateEdge':
      return change.edgeId
    case 'addNode':
    case 'updateNode':
    case 'removeNode':
    case 'removeEdge':
      return undefined
  }
}

/** A patch's fields with the ones it leaves unset taken out, so spreading it never clears a field. */
function setFields<T extends object>(patch: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> }
}
