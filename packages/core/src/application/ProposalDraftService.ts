import type {
  ProposalChange,
  ProposalChangeKey,
  ProposalDraftCreate,
  ProposalDraft as ProposalDraftData,
  ProposalDraftPatch,
  ProposalDraftWrite,
  ProposalId,
  SkillRunId,
  ValidationIssue,
  WorkspaceId,
} from '@braidhq/schema'
import type { Proposal } from '../domain/hitl/Proposal.js'
import type { DraftAuthor } from '../domain/hitl/ProposalDraft.js'
import type { ProposalDraftRepository } from '../domain/hitl/ProposalDraftRepository.js'
import type { ModelRepository } from '../domain/model/ModelRepository.js'
import type { HITLService } from './HITLService.js'
import type { ModelValidationService } from './ModelValidationService.js'
import type { WorkspaceService } from './WorkspaceService.js'
import { ConflictError, NotFoundError } from '../domain/errors.js'
import { changeKey, ProposalDraft, runOf } from '../domain/hitl/ProposalDraft.js'
import { proposalSubmission } from '../domain/hitl/runSubmission.js'
import { newProposalId } from '../domain/ids.js'
import { KeyedLock } from './KeyedLock.js'

/** A draft a run left behind, named so the run can say what was lost. */
export interface DiscardedDraft {
  readonly id: ProposalId
  readonly changeCount: number
}

/** What a skill runner needs from drafts, which is to clear a run's when the run ends. */
export interface RunDraftCleanup {
  discardRun: (runId: SkillRunId) => Promise<readonly DiscardedDraft[]>
}

export interface ProposalDraftServiceDeps {
  hitlService: HITLService
  draftRepository: ProposalDraftRepository
  modelRepository: ModelRepository
  modelValidationService: ModelValidationService
  workspaceService: WorkspaceService
}

/**
 * Proposals written in pieces before anyone reviews them.
 *
 * A write is refused only when it would break the graph's shape, such as an edge left without one of its ends.
 * Anything else validation finds is kept with the draft and reported, and blocks only the submit,
 * so a caller fixes one node by sending that node again rather than the batch it came in.
 * Drafts stay out of the proposal store, and so out of the review queue, the workspace history,
 * and every count of what a run has proposed, none of which should see work still being written.
 */
export class ProposalDraftService implements RunDraftCleanup {
  // Writes to one draft, and the discard at a run's end, take turns,
  // so none of them works from a draft another replaced.
  private readonly lock = new KeyedLock<ProposalId>()

  constructor(private readonly deps: ProposalDraftServiceDeps) {}

  async open(input: { workspaceId: WorkspaceId, author: DraftAuthor, fields: ProposalDraftCreate }): Promise<ProposalDraftData> {
    await this.deps.hitlService.assertRunMaySubmit(input.workspaceId, runOf(input.author), proposalSubmission)
    const held = await this.deps.draftRepository.findOpen(input.workspaceId, input.author)
    if (held)
      throw new ConflictError(`Draft "${held.id}" is already open. Put changes into it, submit it, or discard it, rather than opening another.`)
    const draft = ProposalDraft.open({ id: newProposalId(), ...input })
    await this.deps.draftRepository.save(draft)
    return draft.toData()
  }

  async get(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor): Promise<ProposalDraftData> {
    return (await this.require(workspaceId, draftId, caller)).toData()
  }

  async update(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor, patch: ProposalDraftPatch): Promise<ProposalDraftData> {
    return this.lock.run(draftId, async () => {
      const draft = (await this.require(workspaceId, draftId, caller)).update(patch)
      await this.deps.draftRepository.save(draft)
      return draft.toData()
    })
  }

  async put(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor, changes: readonly ProposalChange[]): Promise<ProposalDraftWrite> {
    return this.lock.run(draftId, async () => {
      const current = await this.require(workspaceId, draftId, caller)
      const { draft, keys } = current.put(changes)
      return this.write(current, draft, keys)
    })
  }

  async drop(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor, keys: readonly ProposalChangeKey[]): Promise<ProposalDraftWrite> {
    return this.lock.run(draftId, async () => {
      const current = await this.require(workspaceId, draftId, caller)
      return this.write(current, current.drop(keys), keys)
    })
  }

  /** Files the draft as a pending proposal under the same id. Refused while validation still finds an error. */
  async submit(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor): Promise<Proposal> {
    return this.lock.run(draftId, async () => {
      const draft = await this.require(workspaceId, draftId, caller)
      const proposal = await this.deps.hitlService.submitProposal({ workspaceId, ...draft.toSubmission() })
      await this.deps.draftRepository.remove(draftId)
      return proposal
    })
  }

  /** Throws the draft away, for an author who decides not to propose after all. */
  async discard(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor): Promise<void> {
    await this.lock.run(draftId, async () => {
      await this.require(workspaceId, draftId, caller)
      await this.deps.draftRepository.remove(draftId)
    })
  }

  /**
   * Throws away every draft the run left, once any write still in flight on it has finished.
   *
   * A draft a submit in flight files is gone by the time this runs, so it is never reported as lost.
   */
  async discardRun(runId: SkillRunId): Promise<readonly DiscardedDraft[]> {
    const owned = await this.deps.draftRepository.listByRun(runId)
    const discarded = await Promise.all(owned.map(draft => this.lock.run(draft.id, async () => {
      const left = await this.deps.draftRepository.find(draft.id)
      if (!left)
        return undefined
      await this.deps.draftRepository.remove(left.id)
      return { id: left.id, changeCount: left.changeCount }
    })))
    return discarded.filter((draft): draft is DiscardedDraft => draft !== undefined)
  }

  /**
   * Keeps `next` unless it breaks the graph's shape, and reports what validation finds on it.
   *
   * The issues returned are the ones on the targets this call named, and any this call newly caused elsewhere.
   * The rest were there before the call, and repeating them on every write would fill the caller's context.
   */
  private async write(current: ProposalDraft, next: ProposalDraft, touched: readonly ProposalChangeKey[]): Promise<ProposalDraftWrite> {
    const { workspaceId } = next
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const snapshot = await this.deps.modelRepository.load(workspaceId)
    const operations = next.toOperations()
    const broken = [...next.integrityIssues(), ...this.deps.modelValidationService.checkIntegrity(snapshot, operations)]
    if (broken.length > 0)
      throw await this.deps.hitlService.refusal(workspaceId, broken)
    const [before, after] = await Promise.all([
      this.deps.modelValidationService.validateOperations(snapshot, current.toOperations(), workspace),
      this.deps.modelValidationService.validateOperations(snapshot, operations, workspace),
    ])
    await this.deps.draftRepository.save(next)
    const named = new Set<string>(touched)
    const known = new Set(before.issues.map(signature))
    return {
      id: next.id,
      keys: [...touched],
      changeCount: next.changeCount,
      issues: after.issues.filter(issue => targets(issue).some(key => named.has(key)) || !known.has(signature(issue))),
    }
  }

  /**
   * The caller's draft, or not-found.
   *
   * Someone else's draft is reported as absent rather than forbidden, so the answer never confirms that it exists.
   */
  private async require(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor): Promise<ProposalDraft> {
    const draft = await this.deps.draftRepository.find(draftId)
    if (!draft || draft.workspaceId !== workspaceId || !draft.isOwnedBy(caller))
      throw new NotFoundError(`Draft "${draftId}" not found. A run's draft lasts only as long as the run.`)
    return draft
  }
}

/** The keys of the node and edge an issue is about. */
function targets(issue: ValidationIssue): ProposalChangeKey[] {
  return [
    ...(issue.nodeId ? [changeKey({ nodeId: issue.nodeId })] : []),
    ...(issue.edgeId ? [changeKey({ edgeId: issue.edgeId })] : []),
  ]
}

function signature(issue: ValidationIssue): string {
  return `${issue.code}|${issue.nodeId ?? ''}|${issue.edgeId ?? ''}|${issue.message}`
}
