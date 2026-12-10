import type {
  ProposalChange,
  ProposalChangeKey,
  ProposalDraft as ProposalDraftData,
  ProposalDraftOpen,
  ProposalDraftUpdate,
  ProposalDraftWrite,
  ProposalId,
  SkillRunId,
  UserId,
  ValidationIssue,
  WorkspaceId,
} from '@braidhq/schema'
import type { Proposal } from '../domain/hitl/Proposal.js'
import type { DraftOwner } from '../domain/hitl/ProposalDraft.js'
import type { ModelRepository } from '../domain/model/ModelRepository.js'
import type { HITLService } from './HITLService.js'
import type { ModelValidationService } from './ModelValidationService.js'
import type { WorkspaceService } from './WorkspaceService.js'
import { ConflictError, NotFoundError, ValidationError } from '../domain/errors.js'
import { ProposalDraft } from '../domain/hitl/ProposalDraft.js'
import { newProposalId } from '../domain/ids.js'

export interface ProposalDraftServiceDeps {
  hitlService: HITLService
  modelRepository: ModelRepository
  modelValidationService: ModelValidationService
  workspaceService: WorkspaceService
}

/**
 * Proposals written in pieces before anyone reviews them.
 *
 * A draft lives in this process only.
 * It belongs to a run, and a run does not outlive the process, so there is nothing for a stored draft to come back to.
 * Keeping drafts out of the proposal store also keeps them out of the review queue, the workspace history,
 * and every count of what a run has proposed, none of which should see work still being written.
 *
 * Every write is checked against the live graph and refused whole when the draft would then fail,
 * so a draft is valid at every step and submitting it meets no structural surprise.
 */
export class ProposalDraftService {
  private readonly drafts = new Map<ProposalId, ProposalDraft>()
  // The tail of each draft's queue of writes, so concurrent calls on one draft apply one after the other.
  private readonly queues = new Map<ProposalId, Promise<unknown>>()

  constructor(private readonly deps: ProposalDraftServiceDeps) {}

  async open(input: { workspaceId: WorkspaceId, owner: DraftOwner, fields: ProposalDraftOpen }): Promise<ProposalDraftData> {
    await this.deps.hitlService.assertRunMayPropose(input.workspaceId, runOf(input.owner))
    const held = [...this.drafts.values()].find(draft => draft.workspaceId === input.workspaceId && draft.isOwnedBy(input.owner))
    if (held)
      throw new ConflictError(`Draft "${held.id}" is already open. Put changes into it, or submit it, rather than opening another.`)
    const draft = ProposalDraft.open({ id: newProposalId(), ...input })
    this.drafts.set(draft.id, draft)
    return draft.toData()
  }

  get(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftOwner): ProposalDraftData {
    return this.require(workspaceId, draftId, caller).toData()
  }

  async update(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftOwner, patch: ProposalDraftUpdate): Promise<ProposalDraftData> {
    return this.serialize(draftId, async () => {
      const draft = this.require(workspaceId, draftId, caller).update(patch)
      this.drafts.set(draftId, draft)
      return draft.toData()
    })
  }

  async put(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftOwner, changes: readonly ProposalChange[]): Promise<ProposalDraftWrite> {
    return this.serialize(draftId, async () => {
      const { draft, keys } = this.require(workspaceId, draftId, caller).put(changes)
      return this.store(draft, keys)
    })
  }

  async drop(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftOwner, keys: readonly ProposalChangeKey[]): Promise<ProposalDraftWrite> {
    return this.serialize(draftId, async () => {
      const draft = this.require(workspaceId, draftId, caller).drop(keys)
      return this.store(draft, [])
    })
  }

  async submit(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftOwner, submitterId: UserId | undefined): Promise<Proposal> {
    return this.serialize(draftId, async () => {
      const draft = this.require(workspaceId, draftId, caller)
      if (draft.changeCount === 0)
        throw new ValidationError(`Draft "${draftId}" holds no changes, so there is nothing to submit.`)
      const skillRunId = runOf(draft.owner)
      const proposal = await this.deps.hitlService.submitProposal({
        id: draft.id,
        workspaceId,
        operations: draft.toOperations(),
        rationale: draft.rationale,
        ...(draft.generatedBy ? { generatedBy: draft.generatedBy } : {}),
        ...(draft.externalReferences ? { externalReferences: draft.externalReferences } : {}),
        ...(draft.clarificationId ? { clarificationId: draft.clarificationId } : {}),
        ...(skillRunId ? { skillRunId } : {}),
        ...(submitterId ? { submitterId } : {}),
      })
      this.drafts.delete(draftId)
      return proposal
    })
  }

  /** Forgets every draft the run left unsubmitted, and returns them so the run can be told what it lost. */
  discardRun(runId: SkillRunId): ProposalDraft[] {
    const owned = [...this.drafts.values()].filter(draft => draft.isOwnedBy({ runId }))
    for (const draft of owned)
      this.drafts.delete(draft.id)
    return owned
  }

  /**
   * Validates the draft against the live graph and keeps it only when nothing fails.
   *
   * The issues returned are the ones on the targets this call named.
   * Anything else in the graph was already there before the call,
   * and repeating it on every write would fill the caller's context with it.
   */
  private async store(draft: ProposalDraft, touched: readonly ProposalChangeKey[]): Promise<ProposalDraftWrite> {
    const workspace = await this.deps.workspaceService.findById(draft.workspaceId)
    const snapshot = await this.deps.modelRepository.load(draft.workspaceId)
    const result = await this.deps.modelValidationService.validateOperations(snapshot, draft.toOperations(), workspace)
    if (!result.ok)
      throw new ValidationError(describeRefusal(result.issues), result.issues.filter(issue => issue.severity === 'error'))
    this.drafts.set(draft.id, draft)
    const named = new Set<string>(touched)
    return {
      id: draft.id,
      keys: [...touched],
      changeCount: draft.changeCount,
      issues: result.issues.filter(issue => named.has(`node:${issue.nodeId}`) || named.has(`edge:${issue.edgeId}`)),
    }
  }

  /**
   * The caller's draft, or not-found.
   *
   * Someone else's draft is reported as absent rather than forbidden, so the answer never confirms that it exists.
   */
  private require(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftOwner): ProposalDraft {
    const draft = this.drafts.get(draftId)
    if (!draft || draft.workspaceId !== workspaceId || !draft.isOwnedBy(caller))
      throw new NotFoundError(`Draft "${draftId}" not found. A draft lasts only as long as the run that opened it.`)
    return draft
  }

  private async serialize<T>(draftId: ProposalId, write: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(draftId) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(write)
    this.queues.set(draftId, next)
    try {
      return await next
    }
    finally {
      if (this.queues.get(draftId) === next)
        this.queues.delete(draftId)
    }
  }
}

function runOf(owner: DraftOwner): SkillRunId | undefined {
  return 'runId' in owner ? owner.runId : undefined
}

function describeRefusal(issues: readonly ValidationIssue[]): string {
  const errors = issues.filter(issue => issue.severity === 'error')
  return `The draft would no longer validate, so nothing was written. ${errors.map(issue => `[${issue.code}] ${issue.message}`).join('; ')}`
}
