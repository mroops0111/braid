import type {
  Actor,
  ClarificationId,
  CommitSha,
  ExternalReference,
  GraphOperation,
  ProposalChangeCounts,
  ProposalCreate,
  Proposal as ProposalData,
  ProposalId,
  ProposalMergeSuggestion,
  ProposalStatus,
  ProposalSummary,
  SkillId,
  SkillRunId,
  SourceUnit,
  Timestamp,
  UserId,
  WorkspaceId,
} from '@braidhq/schema'
import { ConflictError } from '../errors.js'

/**
 * What a proposal is filed with. `id` is a draft's, when the proposal was written as one first.
 * `baseCommit` is the commit the draft was opened at, which no caller sends.
 */
export type ProposalFiling = ProposalCreate & { readonly submitterId?: UserId, readonly id?: ProposalId, readonly baseCommit?: CommitSha }

/** Why a proposal with no skill behind it is refused, worded once for every place that checks. */
export const UNNAMED_SKILL_MESSAGE = 'A proposal must name the skill that produced it in `generatedBy`, or be filed by a run that does.'

export class Proposal {
  constructor(private readonly data: ProposalData) {}

  get id(): ProposalId { return this.data.id }
  get workspaceId(): WorkspaceId { return this.data.workspaceId }
  get status(): ProposalStatus { return this.data.status }
  get operations(): readonly GraphOperation[] { return this.data.operations }
  get generatedBy(): SkillId { return this.data.generatedBy }
  get generatedAt(): Timestamp { return this.data.generatedAt }
  get rationale(): string { return this.data.rationale }
  get reviewedBy(): UserId | undefined { return this.data.reviewedBy }
  get owner(): Actor { return this.data.owner }
  get ownerDisplayName(): string | undefined { return this.data.ownerDisplayName }
  get ownerKind(): ProposalData['ownerKind'] { return this.data.ownerKind }
  get externalReferences(): readonly ExternalReference[] | undefined { return this.data.externalReferences }
  get clarificationId(): ClarificationId | undefined { return this.data.clarificationId }
  get skillRunId(): SkillRunId | undefined { return this.data.skillRunId }
  get reviewedAt(): Timestamp | undefined { return this.data.reviewedAt }
  get sourceUnits(): readonly SourceUnit[] | undefined { return this.data.sourceUnits }
  get supersededBy(): ProposalId | undefined { return this.data.supersededBy }
  get baseCommit(): CommitSha | undefined { return this.data.baseCommit }
  get mergeSuggestions(): readonly ProposalMergeSuggestion[] { return this.data.mergeSuggestions ?? [] }

  /**
   * Returns a new Proposal in 'applied' state.
   * Caller must persist the new instance and run the operations, we keep the entity pure with no side effects.
   * `landed` is what was merged onto the graph and the commit it was merged onto,
   * so the applied proposal records what it wrote, the way a rebased commit does.
   */
  markApplied(userId: UserId, reviewedAt: Timestamp, landed?: { operations: readonly GraphOperation[], baseCommit?: CommitSha }): Proposal {
    this.requireStatus('pending')
    const { baseCommit: _base, ...rest } = this.data
    return new Proposal({
      ...(landed ? rest : this.data),
      ...(landed ? { operations: [...landed.operations] } : {}),
      ...(landed?.baseCommit ? { baseCommit: landed.baseCommit } : {}),
      status: 'applied',
      reviewedBy: userId,
      reviewedAt,
    })
  }

  /** Returns a new Proposal holding these suggestions, each replacing any held for the same field. */
  withMergeSuggestions(suggestions: readonly ProposalMergeSuggestion[]): Proposal {
    this.requireStatus('pending')
    const replaced = (held: ProposalMergeSuggestion): boolean => suggestions.some(item => item.key === held.key && item.field === held.field)
    return new Proposal({ ...this.data, mergeSuggestions: [...this.mergeSuggestions.filter(held => !replaced(held)), ...suggestions] })
  }

  markRejected(userId: UserId, reviewedAt: Timestamp): Proposal {
    this.requireStatus('pending')
    return new Proposal({
      ...this.data,
      status: 'rejected',
      reviewedBy: userId,
      reviewedAt,
    })
  }

  /**
   * Returns a new Proposal replaced by a newer one before anyone decided on it.
   * Nobody reviewed it, so it carries no reviewer, and it can no longer be applied or rejected.
   */
  markSuperseded(by: ProposalId): Proposal {
    this.requireStatus('pending')
    return new Proposal({ ...this.data, status: 'superseded', supersededBy: by })
  }

  toData(): ProposalData {
    return this.data
  }

  /** This proposal as a list shows it, with its operations counted by kind rather than carried. */
  toSummary(): ProposalSummary {
    const { operations, mergeSuggestions: _suggestions, ...rest } = this.data
    return { ...rest, changeCounts: countChanges(operations) }
  }

  private requireStatus(expectedStatus: ProposalStatus): void {
    if (this.data.status !== expectedStatus) {
      const replacement = this.data.supersededBy ? `, replaced by "${this.data.supersededBy}"` : ''
      throw new ConflictError(`Proposal "${this.data.id}" is ${this.data.status}${replacement}, not ${expectedStatus}`)
    }
  }
}

function countChanges(operations: readonly GraphOperation[]): ProposalChangeCounts {
  const counts: ProposalChangeCounts = { addNode: 0, updateNode: 0, removeNode: 0, addEdge: 0, updateEdge: 0, removeEdge: 0 }
  for (const operation of operations) {
    switch (operation.operation) {
      case 'addNode': counts.addNode += 1
        break
      case 'addNodes': counts.addNode += operation.payloads.length
        break
      case 'updateNode': counts.updateNode += 1
        break
      case 'updateNodes': counts.updateNode += operation.updates.length
        break
      case 'removeNode': counts.removeNode += 1
        break
      case 'removeNodes': counts.removeNode += operation.nodeIds.length
        break
      case 'addEdge': counts.addEdge += 1
        break
      case 'addEdges': counts.addEdge += operation.payloads.length
        break
      case 'updateEdge': counts.updateEdge += 1
        break
      case 'updateEdges': counts.updateEdge += operation.updates.length
        break
      case 'removeEdge': counts.removeEdge += 1
        break
      case 'removeEdges': counts.removeEdge += operation.edgeIds.length
        break
      default: {
        const exhaustive: never = operation
        throw new Error(`Unknown operation ${JSON.stringify(exhaustive)}`)
      }
    }
  }
  return counts
}
