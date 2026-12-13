import type {
  ProposalChange,
  ProposalChangeKey,
  ProposalDraftCreate,
  ProposalDraft as ProposalDraftData,
  ProposalDraftPatch,
  ProposalDraftWrite,
  ProposalId,
  SkillRunId,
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
import { issuesWorthReporting } from '../domain/hitl/issuesWorthReporting.js'
import { ProposalDraft, runOf } from '../domain/hitl/ProposalDraft.js'
import { proposalSubmission } from '../domain/hitl/runSubmission.js'
import { newProposalId } from '../domain/ids.js'
import { KeyedLock } from './KeyedLock.js'

// How many ended runs are remembered, far more than could have an open still in flight.
const ENDED_RUNS_KEPT = 1000

/** A draft a run left holding changes, named so the run can say what was lost. */
export interface DiscardedDraft {
  readonly id: ProposalId
  readonly changeCount: number
}

export interface ProposalDraftServiceDeps {
  hitlService: Pick<HITLService, 'assertRunMaySubmit' | 'buildRefusal' | 'submitProposal'>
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
export class ProposalDraftService {
  // Writes to one draft, and the discard at a run's end, take turns,
  // so none of them works from a draft another replaced.
  private readonly lock = new KeyedLock<ProposalId>()
  // Opens by one author take turns, so two at once cannot both find nothing open and each save a draft.
  // The discard at a run's end takes the same turn, and marks the run ended,
  // so an open in flight cannot save a draft after it, even one still checking whether the run may submit.
  private readonly openLock = new KeyedLock<string>()
  // Oldest first, and cut at a bound, since the race it closes lasts only as long as an open already under way.
  private readonly endedRuns = new Set<SkillRunId>()

  constructor(private readonly deps: ProposalDraftServiceDeps) {}

  async open(input: { workspaceId: WorkspaceId, author: DraftAuthor, fields: ProposalDraftCreate }): Promise<ProposalDraftData> {
    await this.deps.hitlService.assertRunMaySubmit(input.workspaceId, runOf(input.author), proposalSubmission)
    return this.openLock.run(openTurn(input.workspaceId, input.author), async () => {
      const runId = runOf(input.author)
      if (runId && this.endedRuns.has(runId))
        throw new ConflictError(`Run "${runId}" has ended, so it cannot open a draft.`)
      const held = await this.deps.draftRepository.findOpen(input.workspaceId, input.author)
      if (held)
        throw new ConflictError(`Draft "${held.id}" is already open. Put changes into it, submit it, or discard it, rather than opening another.`)
      const draft = ProposalDraft.open({ id: newProposalId(), ...input })
      await this.deps.draftRepository.save(draft)
      return draft.toData()
    })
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
      return this.write(current, draft, { keys, named: keys })
    })
  }

  async drop(workspaceId: WorkspaceId, draftId: ProposalId, caller: DraftAuthor, keys: readonly ProposalChangeKey[]): Promise<ProposalDraftWrite> {
    return this.lock.run(draftId, async () => {
      const current = await this.require(workspaceId, draftId, caller)
      // A drop names targets it takes out, so only what it newly causes is worth reporting.
      return this.write(current, current.drop(keys), { keys, named: [] })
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
   * Throws away every draft the run left, once any write still in flight on it has finished, and names those that held changes.
   *
   * A draft a submit in flight files is gone by the time this runs, so it is never reported as lost.
   * An empty draft lost nothing, so it goes unreported.
   * The run is marked ended, so an open that reaches its turn later is refused rather than saving a draft nobody will discard.
   */
  async discardRun(runId: SkillRunId): Promise<readonly DiscardedDraft[]> {
    return this.openLock.run(runTurn(runId), async () => {
      this.endedRuns.add(runId)
      if (this.endedRuns.size > ENDED_RUNS_KEPT)
        this.endedRuns.delete(this.endedRuns.values().next().value!)
      const owned = await this.deps.draftRepository.listByRun(runId)
      const discarded = await Promise.all(owned.map(draft => this.lock.run(draft.id, async () => {
        const left = await this.deps.draftRepository.find(draft.id)
        if (!left)
          return undefined
        await this.deps.draftRepository.remove(left.id)
        return left.changeCount > 0 ? { id: left.id, changeCount: left.changeCount } : undefined
      })))
      return discarded.filter((draft): draft is DiscardedDraft => draft !== undefined)
    })
  }

  /**
   * Keeps `next` unless it breaks the graph's shape, and reports what validation finds on it.
   *
   * `keys` are what the response names, and `named` the targets whose issues are reported whatever they were before.
   */
  private async write(
    current: ProposalDraft,
    next: ProposalDraft,
    call: { keys: readonly ProposalChangeKey[], named: readonly ProposalChangeKey[] },
  ): Promise<ProposalDraftWrite> {
    const { workspaceId } = next
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const snapshot = await this.deps.modelRepository.load(workspaceId)
    const operations = next.toOperations()
    const broken = [...next.integrityIssues(snapshot), ...this.deps.modelValidationService.integrityIssues(snapshot, operations)]
    if (broken.length > 0)
      throw await this.deps.hitlService.buildRefusal(workspaceId, broken)
    const [before, after] = await Promise.all([
      this.deps.modelValidationService.validateOperations(snapshot, current.toOperations(), workspace),
      this.deps.modelValidationService.validateOperations(snapshot, operations, workspace),
    ])
    await this.deps.draftRepository.save(next)
    return {
      id: next.id,
      keys: [...call.keys],
      changeCount: next.changeCount,
      issues: issuesWorthReporting({ before: before.issues, after: after.issues, named: call.named, draftWasEmpty: current.changeCount === 0 }),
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

/**
 * The turn an author takes to open a draft, the author's own slot in the workspace, or the run itself when a run is writing.
 *
 * A run writes in one workspace only, so keying it by the run alone guards the same slot,
 * and lets the discard at its end, which knows only the run, take the same turn.
 */
function openTurn(workspaceId: WorkspaceId, author: DraftAuthor): string {
  switch (author.kind) {
    case 'run':
      return runTurn(author.runId)
    case 'person':
      return `${workspaceId}|person:${author.userId}`
  }
}

/** The turn every open by one run takes, and the discard at its end. */
function runTurn(runId: SkillRunId): string {
  return `run:${runId}`
}
