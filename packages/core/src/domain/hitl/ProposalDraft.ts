import type {
  GraphOperation,
  ProposalChange,
  ProposalChangeKey,
  ProposalDraft as ProposalDraftData,
  ProposalDraftOpen,
  ProposalDraftUpdate,
  ProposalId,
  SkillRunId,
  UserId,
  WorkspaceId,
} from '@braidhq/schema'
import { ValidationError } from '../errors.js'
import { newEdgeId, newNodeId } from '../ids.js'

/** Who may write to a draft. That is the run that opened it, or the person when no run did. */
export type DraftOwner = { readonly runId: SkillRunId } | { readonly userId: UserId }

// The order operations are emitted in, so one pass applies them.
const OPERATION_ORDER: readonly ProposalChange['operation'][] = [
  'removeEdge',
  'removeNode',
  'addNode',
  'updateNode',
  'addEdge',
  'updateEdge',
]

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
    readonly owner: DraftOwner,
    private readonly fields: ProposalDraftOpen,
    private readonly changes: ReadonlyMap<ProposalChangeKey, ProposalChange>,
  ) {}

  static open(input: { id: ProposalId, workspaceId: WorkspaceId, owner: DraftOwner, fields: ProposalDraftOpen }): ProposalDraft {
    return new ProposalDraft(input.id, input.workspaceId, input.owner, input.fields, new Map())
  }

  get changeCount(): number { return this.changes.size }
  get rationale(): string { return this.fields.rationale }
  get externalReferences(): ProposalDraftOpen['externalReferences'] { return this.fields.externalReferences }
  get clarificationId(): ProposalDraftOpen['clarificationId'] { return this.fields.clarificationId }
  get generatedBy(): ProposalDraftOpen['generatedBy'] { return this.fields.generatedBy }

  isOwnedBy(caller: DraftOwner): boolean {
    if ('runId' in this.owner)
      return 'runId' in caller && caller.runId === this.owner.runId
    return 'userId' in caller && caller.userId === this.owner.userId
  }

  update(patch: ProposalDraftUpdate): ProposalDraft {
    return new ProposalDraft(this.id, this.workspaceId, this.owner, { ...this.fields, ...definedOnly(patch) } as ProposalDraftOpen, this.changes)
  }

  /** Adds the changes, replacing any held for the same target, and gives each the key it is held under. */
  put(changes: readonly ProposalChange[]): { draft: ProposalDraft, keys: ProposalChangeKey[] } {
    const next = new Map(this.changes)
    const keys = changes.map((change) => {
      const identified = withId(change)
      const key = keyOf(identified)
      next.set(key, identified)
      return key
    })
    return { draft: new ProposalDraft(this.id, this.workspaceId, this.owner, this.fields, next), keys }
  }

  drop(keys: readonly ProposalChangeKey[]): ProposalDraft {
    const missing = keys.filter(key => !this.changes.has(key))
    if (missing.length > 0)
      throw new ValidationError(`Draft "${this.id}" holds no change for ${missing.join(', ')}.`)
    const next = new Map(this.changes)
    for (const key of keys)
      next.delete(key)
    return new ProposalDraft(this.id, this.workspaceId, this.owner, this.fields, next)
  }

  /**
   * The changes as operations, in an order the graph can apply in one pass.
   *
   * Removals go first, so an id freed by one is available to an addition.
   * Edges are removed before nodes,
   * since removing a node takes its edges with it and the edge removal would then find nothing.
   * Nodes are added before the edges that need them.
   */
  toOperations(): GraphOperation[] {
    const held = [...this.changes.values()]
    return OPERATION_ORDER.flatMap(kind => held.filter(change => change.operation === kind))
  }

  toData(): ProposalDraftData {
    return {
      id: this.id,
      workspaceId: this.workspaceId,
      ...this.fields,
      changes: [...this.changes].map(([key, change]) => ({ key, change })),
    }
  }
}

function withId(change: ProposalChange): ProposalChange {
  if (change.operation === 'addNode' && change.payload.id === undefined)
    return { ...change, payload: { ...change.payload, id: newNodeId() } }
  if (change.operation === 'addEdge' && change.payload.id === undefined)
    return { ...change, payload: { ...change.payload, id: newEdgeId() } }
  return change
}

/** Called only after `withId`, so an addition always carries its id. */
function keyOf(change: ProposalChange): ProposalChangeKey {
  switch (change.operation) {
    case 'addNode':
      return `node:${change.payload.id!}` as ProposalChangeKey
    case 'updateNode':
    case 'removeNode':
      return `node:${change.nodeId}` as ProposalChangeKey
    case 'addEdge':
      return `edge:${change.payload.id!}` as ProposalChangeKey
    case 'updateEdge':
    case 'removeEdge':
      return `edge:${change.edgeId}` as ProposalChangeKey
  }
}

/** A patch's fields with the ones it leaves unset taken out, so spreading it never clears a field. */
function definedOnly(patch: ProposalDraftUpdate): Partial<ProposalDraftOpen> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
}
