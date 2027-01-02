import type {
  ClarificationAnswerMode,
  ClarificationCandidate,
  ClarificationCandidateId,
  ClarificationCreate,
  ClarificationId,
  CommitMessage,
  CommitSha,
  GraphOperation,
  ProposalConflictResolution,
  ProposalId,
  ProposalMergeSuggestion,
  RunRecord,
  SkillRunId,
  SourceUnit,
  ValidationIssue,
  WorkspaceId,
} from '@braidhq/schema'
import type { Clock } from '../domain/Clock.js'
import type { WorkspaceHistory } from '../domain/history/WorkspaceHistory.js'
import type { ClarificationRepository } from '../domain/hitl/ClarificationRepository.js'
import type { ProposalMergeResult } from '../domain/hitl/mergeProposal.js'
import type { ProposalFiling } from '../domain/hitl/Proposal.js'
import type { ProposalRepository } from '../domain/hitl/ProposalRepository.js'
import type { RunSubmissionRule } from '../domain/hitl/runSubmission.js'
import type { ModelRepository } from '../domain/model/ModelRepository.js'
import type { ModelSerializer } from '../domain/model/ModelSerializer.js'
import type { RunRepository } from '../domain/skill/RunRepository.js'
import type { SkillRegistry } from '../domain/skill/SkillRegistry.js'
import type { SourceUnitDigest } from '../domain/source/SourceUnitDigest.js'
import type { UserDirectory } from '../domain/users/UserDirectory.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import type { UnitLister } from './BatchService.js'
import type { ModelValidationService } from './ModelValidationService.js'
import type { WorkspaceEventBus } from './WorkspaceEventBus.js'
import type { WorkspaceService } from './WorkspaceService.js'
import { SourceId, UserId } from '@braidhq/schema'
import { ConflictError, ValidationError } from '../domain/errors.js'
import { headCommit } from '../domain/history/WorkspaceHistory.js'
import { Clarification } from '../domain/hitl/Clarification.js'
import { mergeProposal } from '../domain/hitl/mergeProposal.js'
import { Proposal, UNNAMED_SKILL_MESSAGE } from '../domain/hitl/Proposal.js'
import { clarificationSubmission, proposalSubmission } from '../domain/hitl/runSubmission.js'
import { proposalsSupersededBy } from '../domain/hitl/supersession.js'
import { newClarificationCandidateId, newClarificationId, newProposalId } from '../domain/ids.js'
import { runScope } from '../domain/skill/runScope.js'
import { sourceUnitsForRun } from '../domain/source/sourceUnitsForRun.js'
import { noopUserDirectory } from '../domain/users/UserDirectory.js'
import { enrichCommitAuthor } from './enrichCommitAuthor.js'
import { WorkspaceLock } from './WorkspaceLock.js'

/** A proposal merged onto the graph as it stands. */
export interface MergedProposal extends ProposalMergeResult {
  /** The commit whose graph it was merged onto. Absent with no history. */
  readonly headCommit?: CommitSha
}

/** A merge suggestion as it is written, before the server stamps when and by whom. */
export type ProposalMergeSuggestionInput = Pick<ProposalMergeSuggestion, 'key' | 'field' | 'value'>

/** Who writes a merge suggestion: a person, or a run acting for one. */
export interface SuggestionAuthor {
  readonly userId: UserId
  readonly skillRunId?: SkillRunId
}

// Generic system author for submit commits, until account management supplies real per-user attribution.
const SUBMIT_USER_ID = UserId.parse('braid-skill')

export interface HITLServiceDeps {
  proposalRepository: ProposalRepository
  clarificationRepository: ClarificationRepository
  modelRepository: ModelRepository
  modelValidationService: ModelValidationService
  workspaceService: WorkspaceService
  clock: Clock
  /**
   * All three needed to stamp which source units a proposal came from, and at which version.
   * Absent, the proposal carries none, and coverage falls back to reading the run's own arguments.
   */
  runRepository?: RunRepository
  unitLister?: UnitLister
  sourceUnitDigest?: SourceUnitDigest
  eventBus?: WorkspaceEventBus
  /** Says which skills restate a document. Absent, no proposal replaces another. */
  skillRegistry?: SkillRegistry
  // Both required together. Absence makes the commit hook a no-op.
  history?: WorkspaceHistory
  modelSerializer?: ModelSerializer
  /** Inject so HistoryService.restore can share the same exclusion domain. */
  workspaceLock?: WorkspaceLock
  /**
   * Looks up displayName + email to snapshot into git author at commit time.
   * Defaults to `noopUserDirectory` (no rewrite) so existing tests keep their `Author: <userId>` shape.
   */
  userDirectory?: UserDirectory
}

export class HITLService {
  // Serialises mutation + commit on the same workspace.
  private readonly workspaceLock: WorkspaceLock
  private readonly userDirectory: UserDirectory

  constructor(private readonly deps: HITLServiceDeps) {
    this.workspaceLock = deps.workspaceLock ?? new WorkspaceLock()
    this.userDirectory = deps.userDirectory ?? noopUserDirectory
  }

  /**
   * The source units the run that produced this was pointed at.
   *
   * Read from the run's own arguments and the observation store, never from the caller.
   * A proposal naming its own scope could name a document it never read,
   * and coverage would then rest on the model's account of itself, rather than on what the server watched it do.
   */
  /**
   * What a run recorded about itself, and the workspace it ran in.
   *
   * Both are what a handoff is filled in from, so they are read together.
   * A skill naming itself, or the documents it read, is a field it can get wrong on every call,
   * while the record already holds the answer.
   */
  private async runBehind(
    workspaceId: WorkspaceId,
    skillRunId: SkillRunId | undefined,
  ): Promise<{ workspace: Workspace, record: RunRecord } | undefined> {
    if (!skillRunId || !this.deps.runRepository)
      return undefined
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const record = (await this.deps.runRepository.listRecords(workspace)).find(item => item.runId === skillRunId)
    return record ? { workspace, record } : undefined
  }

  private async scopeOf(run: { workspace: Workspace, record: RunRecord } | undefined): Promise<SourceUnit[]> {
    const { unitLister, sourceUnitDigest } = this.deps
    if (!run || !unitLister || !sourceUnitDigest)
      return []
    const { workspace, record } = run
    const named = sourceUnitsForRun(runScope(record), await unitLister(workspace))
    // Hashed here rather than read from the observation store, which records what a completed run saw,
    // and so is either absent or one version behind when a proposal is filed.
    return Promise.all(named.map(async unit => ({
      sourceId: SourceId.parse(unit.sourceId),
      path: unit.value,
      sha: await sourceUnitDigest.computeSha(workspace, SourceId.parse(unit.sourceId), unit.value),
    })))
  }

  /**
   * What a run has already committed to, read from what it wrote.
   *
   * Checked against the records rather than against anything held in memory,
   * because a process restart must not let a run submit twice.
   * Which rule applies is the kind's own,
   * so a new kind of output brings a rule with it, rather than another arm of a conditional here.
   * Public so output written in pieces, such as a proposal draft, hears the rule when it starts rather than at the end.
   */
  async assertRunMaySubmit(
    workspaceId: WorkspaceId,
    skillRunId: SkillRunId | undefined,
    rule: RunSubmissionRule,
  ): Promise<void> {
    if (!skillRunId)
      return
    const [proposals, pending] = await Promise.all([
      this.deps.proposalRepository.list({ workspaceId }),
      this.deps.clarificationRepository.list({ workspaceId, statuses: ['pending'] }),
    ])
    const refusal = rule.refuse(skillRunId, {
      proposals: proposals.filter(proposal => proposal.skillRunId === skillRunId),
      blocking: pending.filter(
        clarification => clarification.skillRunId === skillRunId && clarification.answerMode === 'resumes',
      ),
    })
    if (refusal)
      throw new ConflictError(refusal)
  }

  /**
   * Whether a conversation will be parked on this answer.
   *
   * A watched run stops and waits, so answering carries it on.
   * An unattended one has nobody to answer it in time, so its question stands alone from the moment it is asked.
   * Read from the run's own record, which outlives the process, rather than from anything the asker says about itself.
   */
  private async answerModeFor(
    workspaceId: WorkspaceId,
    skillRunId: SkillRunId | undefined,
  ): Promise<ClarificationAnswerMode | undefined> {
    if (!skillRunId || !this.deps.runRepository)
      return undefined
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const record = (await this.deps.runRepository.listRecords(workspace)).find(item => item.runId === skillRunId)
    if (!record)
      return undefined
    return record.unattended ? 'standing' : 'resumes'
  }

  /** `id` is the draft's, so the proposal keeps the id its writer already holds. */
  async submitProposal(submission: ProposalFiling): Promise<Proposal> {
    await this.assertRunMaySubmit(submission.workspaceId, submission.skillRunId, proposalSubmission)
    await this.assertOperationsValid(submission.workspaceId, submission.operations)
    const run = await this.runBehind(submission.workspaceId, submission.skillRunId)
    const generatedBy = run?.record.skillId ?? submission.generatedBy
    if (!generatedBy)
      throw new ValidationError(UNNAMED_SKILL_MESSAGE)
    const generatedAt = this.deps.clock.now()
    const sourceUnits = await this.scopeOf(run)
    const submitter = submission.submitterId ? await this.userDirectory.resolve(submission.submitterId) : null
    const proposal = new Proposal({
      id: submission.id ?? newProposalId(),
      workspaceId: submission.workspaceId,
      status: 'pending',
      operations: submission.operations,
      generatedBy,
      generatedAt,
      rationale: submission.rationale,
      ...(submission.externalReferences ? { externalReferences: submission.externalReferences } : {}),
      ...(submission.clarificationId ? { clarificationId: submission.clarificationId } : {}),
      ...(submission.skillRunId ? { skillRunId: submission.skillRunId } : {}),
      ...(sourceUnits.length > 0 ? { sourceUnits } : {}),
      ...(submission.baseCommit ? { baseCommit: submission.baseCommit } : {}),
      owner: submission.submitterId ?? 'system',
      ...(submitter?.displayName ? { ownerDisplayName: submitter.displayName } : {}),
      ...(submitter?.kind ? { ownerKind: submitter.kind } : {}),
    })
    return this.withLockedWorkspace(submission.workspaceId, async (workspace) => {
      const superseded = await this.proposalsRetiredBy(workspace, proposal)
      await this.deps.proposalRepository.save(proposal)
      for (const older of superseded)
        await this.deps.proposalRepository.save(older)
      // Submit commits so collaborators see the artefact via `git pull`.
      // Attribution stays generic until account management lands.
      await this.commitWorkspaceChange(workspace, {
        kind: 'proposal-submit',
        subject: superseded.length > 0
          ? `submitted ${proposal.id}, superseding ${superseded.map(older => older.id).join(', ')}`
          : `submitted ${proposal.id}`,
        userId: SUBMIT_USER_ID,
        proposalId: proposal.id,
      })
      this.deps.eventBus?.publish({
        type: 'proposal.created',
        workspaceId: proposal.workspaceId,
        proposalId: proposal.id,
        ...(proposal.skillRunId ? { skillRunId: proposal.skillRunId } : {}),
        at: this.deps.clock.now(),
      })
      return proposal
    })
  }

  /**
   * The pending proposals this one repeats, marked superseded, so a document re-read after each change leaves one proposal waiting.
   * Read under the workspace lock its caller holds, so two submits cannot each supersede the other.
   * The skill is looked up only when something would be retired, since that reads every skill file.
   * Studio refreshes on the submit's own `proposal.created`, so the retired ones need no event of their own.
   */
  private async proposalsRetiredBy(workspace: Workspace, newer: Proposal): Promise<Proposal[]> {
    const pending = await this.deps.proposalRepository.list({ workspaceId: newer.workspaceId, statuses: ['pending'] })
    const repeated = proposalsSupersededBy(newer, pending)
    if (repeated.length === 0)
      return []
    const skill = await this.deps.skillRegistry?.find(workspace, newer.generatedBy)
    return skill?.braidFields.restatesUnit ? repeated.map(older => older.markSuperseded(newer.id)) : []
  }

  /** Candidates are only validated at answer time, since each picks a different op set. */
  async submitClarification(draft: ClarificationCreate & { submitterId?: UserId, skillRunId?: SkillRunId }): Promise<Clarification> {
    await this.assertRunMaySubmit(draft.workspaceId, draft.skillRunId, clarificationSubmission)
    const answerMode = await this.answerModeFor(draft.workspaceId, draft.skillRunId)
    const generatedBy = (await this.runBehind(draft.workspaceId, draft.skillRunId))?.record.skillId
    const submitter = draft.submitterId ? await this.userDirectory.resolve(draft.submitterId) : null
    const clarification = new Clarification({
      id: newClarificationId(),
      workspaceId: draft.workspaceId,
      generatedAt: this.deps.clock.now(),
      ...(generatedBy ? { generatedBy } : {}),
      question: draft.question,
      candidates: draft.candidates,
      status: 'pending',
      ...(draft.externalReferences ? { externalReferences: draft.externalReferences } : {}),
      origin: draft.origin ?? 'skill',
      ...(draft.context ? { context: draft.context } : {}),
      ...(draft.relatedNode ? { relatedNode: draft.relatedNode } : {}),
      ...(draft.ambiguityType ? { ambiguityType: draft.ambiguityType } : {}),
      ...(draft.skillRunId ? { skillRunId: draft.skillRunId } : {}),
      ...(answerMode ? { answerMode } : {}),
      owner: draft.submitterId ?? 'system',
      ...(submitter?.displayName ? { ownerDisplayName: submitter.displayName } : {}),
      ...(submitter?.kind ? { ownerKind: submitter.kind } : {}),
    })
    return this.withLockedWorkspace(draft.workspaceId, async (workspace) => {
      await this.deps.clarificationRepository.save(clarification)
      await this.commitWorkspaceChange(workspace, {
        kind: 'clarification-submit',
        subject: `submitted ${clarification.id}`,
        userId: SUBMIT_USER_ID,
        clarificationId: clarification.id,
      })
      this.deps.eventBus?.publish({
        type: 'clarification.created',
        workspaceId: clarification.workspaceId,
        clarificationId: clarification.id,
        at: this.deps.clock.now(),
      })
      return clarification
    })
  }

  /**
   * The proposal carried onto the graph as it stands, with what still needs a person.
   * Read without the lock, so it is a preview. Apply merges again under the lock.
   */
  async mergeOf(proposalId: ProposalId): Promise<MergedProposal> {
    const proposal = await this.deps.proposalRepository.load(proposalId)
    const workspace = await this.deps.workspaceService.findById(proposal.workspaceId)
    return this.mergeOnto(workspace, proposal, [])
  }

  /**
   * Applies the proposal merged onto the graph as it stands, refused while a conflict is left unsettled.
   * The applied proposal records the operations it wrote and the commit it landed on.
   */
  async applyProposal(proposalId: ProposalId, userId: UserId, resolutions: readonly ProposalConflictResolution[] = []): Promise<Proposal> {
    // Outer load discovers the workspace for the lock key. The inner load is the authoritative read post-lock.
    const initial = await this.deps.proposalRepository.load(proposalId)
    return this.withLockedWorkspace(initial.workspaceId, async (workspace) => {
      const proposal = await this.deps.proposalRepository.load(proposalId)
      assertSuggestionsExist(proposal, resolutions)
      const merged = await this.mergeOnto(workspace, proposal, resolutions)
      if (merged.conflicts.length > 0)
        throw new ConflictError(`Proposal "${proposalId}" conflicts with the graph on ${merged.conflicts.map(conflict => `${conflict.key} ${conflict.field}`).join(', ')}. Send a resolution for each in \`resolutions\`, as the proposal's merge lists them.`)
      const applied = proposal.markApplied(userId, this.deps.clock.now(), {
        operations: merged.operations,
        ...(merged.headCommit ? { baseCommit: merged.headCommit } : {}),
      })
      await this.assertOperationsValid(proposal.workspaceId, merged.operations)
      await this.deps.modelRepository.applyOperations(proposal.workspaceId, merged.operations)
      await this.deps.proposalRepository.save(applied)
      await this.applyLinkedClarification(proposal)
      await this.commitWorkspaceChange(
        workspace,
        { kind: 'proposal-apply', subject: `applied ${proposalId}`, userId, proposalId },
        { syncModel: true },
      )
      this.deps.eventBus?.publish({
        type: 'proposal.applied',
        workspaceId: proposal.workspaceId,
        proposalId: proposal.id,
        at: this.deps.clock.now(),
      })
      return applied
    })
  }

  /**
   * Keeps the fields a run wrote into one for a pending proposal, each replacing any held for the same field.
   * Only a field the proposal conflicts on is kept, since a suggestion for anything else would never be offered.
   */
  async suggestMerge(proposalId: ProposalId, suggestions: readonly ProposalMergeSuggestionInput[], author: SuggestionAuthor): Promise<Proposal> {
    const { skillRunId } = author
    const initial = await this.deps.proposalRepository.load(proposalId)
    return this.withLockedWorkspace(initial.workspaceId, async (workspace) => {
      const proposal = await this.deps.proposalRepository.load(proposalId)
      // Built first, so a settled proposal is refused as settled rather than as having no such conflict.
      const suggestedAt = this.deps.clock.now()
      const suggested = proposal.withMergeSuggestions(suggestions.map(item => ({ ...item, suggestedAt, ...(skillRunId ? { skillRunId } : {}) })))
      const { conflicts } = await this.mergeOnto(workspace, proposal, [])
      const stray = suggestions.filter(item => !conflicts.some(conflict => conflict.key === item.key && conflict.field === item.field))
      if (stray.length > 0)
        throw new ValidationError(`Proposal "${proposalId}" has no conflict on ${stray.map(item => `${item.key} ${item.field}`).join(', ')}, so there is nothing to merge there.`)
      await this.deps.proposalRepository.save(suggested)
      await this.commitWorkspaceChange(workspace, {
        kind: 'proposal-suggest',
        subject: `suggested a merge for ${proposalId}`,
        // A run's writes are filed generically, as its submits are. A person's carry their own name.
        userId: skillRunId ? SUBMIT_USER_ID : author.userId,
        proposalId,
      })
      this.deps.eventBus?.publish({
        type: 'proposal.updated',
        workspaceId: proposal.workspaceId,
        proposalId,
        at: suggestedAt,
      })
      return suggested
    })
  }

  /**
   * The proposal merged onto the graph as it stands, measured against the graph at its base commit,
   * or against the graph as it stands when no base was recorded.
   */
  private async mergeOnto(workspace: Workspace, proposal: Proposal, resolutions: readonly ProposalConflictResolution[]): Promise<MergedProposal> {
    const { history } = this.deps
    const current = await this.deps.modelRepository.load(proposal.workspaceId)
    const base = proposal.baseCommit && history ? await history.readGraphAtCommit(workspace, proposal.baseCommit) : current
    const head = history ? await headCommit(history, workspace) : undefined
    const merged = mergeProposal({ base, current, operations: proposal.operations, resolutions, suggestions: proposal.mergeSuggestions })
    return { ...merged, ...(head ? { headCommit: head } : {}) }
  }

  // Close the clarification a proposal resolved, if any, once the change lands.
  // The answered to applied move is guarded by the domain state machine,
  // so an already-closed clarification is left untouched rather than erroring.
  private async applyLinkedClarification(proposal: Proposal): Promise<void> {
    if (!proposal.clarificationId)
      return
    const clarification = await this.deps.clarificationRepository.load(proposal.clarificationId)
    if (clarification.status !== 'answered')
      return
    const applied = clarification.markApplied(proposal.id)
    await this.deps.clarificationRepository.save(applied)
    this.deps.eventBus?.publish({
      type: 'clarification.applied',
      workspaceId: proposal.workspaceId,
      clarificationId: clarification.id,
      proposalId: proposal.id,
      at: this.deps.clock.now(),
    })
  }

  async rejectProposal(proposalId: ProposalId, reason: string, userId: UserId): Promise<Proposal> {
    // Outer load discovers the workspace for the lock key. The inner load is the authoritative read post-lock.
    const initial = await this.deps.proposalRepository.load(proposalId)
    return this.withLockedWorkspace(initial.workspaceId, async (workspace) => {
      const proposal = await this.deps.proposalRepository.load(proposalId)
      const rejected = proposal.markRejected(userId, this.deps.clock.now())
      await this.deps.proposalRepository.save(rejected)
      await this.commitWorkspaceChange(workspace, {
        kind: 'proposal-reject',
        subject: `rejected ${proposalId}: ${reason}`,
        userId,
        proposalId,
      })
      this.deps.eventBus?.publish({
        type: 'proposal.rejected',
        workspaceId: proposal.workspaceId,
        proposalId: proposal.id,
        at: this.deps.clock.now(),
      })
      return rejected
    })
  }

  /** `note` is free-text saved on the answer commit subject. */
  async answerClarification(options: {
    clarificationId: ClarificationId
    selection:
      | { kind: 'existing', candidateId: ClarificationCandidateId }
      | { kind: 'custom', description: string }
    userId: UserId
    note?: string
  }): Promise<Clarification> {
    const { clarificationId, selection, userId, note } = options
    let clarification = await this.deps.clarificationRepository.load(clarificationId)
    let candidateId: ClarificationCandidateId
    if (selection.kind === 'existing') {
      candidateId = selection.candidateId
    }
    else {
      const newCandidate: ClarificationCandidate = {
        id: newClarificationCandidateId(),
        description: selection.description,
        sourceReferences: [],
        proposedOperations: [],
      }
      clarification = clarification.appendCandidate(newCandidate)
      candidateId = newCandidate.id
    }
    const operations = [...clarification.resolveCandidate(candidateId)]
    await this.assertOperationsValid(clarification.workspaceId, operations)

    return this.withLockedWorkspace(clarification.workspaceId, async (workspace) => {
      const answered = clarification.markAnswered(candidateId, userId, this.deps.clock.now())
      await this.deps.clarificationRepository.save(answered)
      await this.commitWorkspaceChange(workspace, {
        kind: 'clarification-answer',
        subject: `answered ${clarificationId}${note ? `: ${note}` : ''}`,
        userId,
        clarificationId,
      })
      this.deps.eventBus?.publish({
        type: 'clarification.answered',
        workspaceId: clarification.workspaceId,
        clarificationId: clarification.id,
        at: this.deps.clock.now(),
      })
      return answered
    })
  }

  /** No graph mutation here. The Proposal apply path (when there is one) handled that. */
  async markClarificationApplied(
    clarificationId: ClarificationId,
    userId: UserId,
    proposalId?: ProposalId,
  ): Promise<Clarification> {
    const clarification = await this.deps.clarificationRepository.load(clarificationId)
    return this.withLockedWorkspace(clarification.workspaceId, async (workspace) => {
      const applied = clarification.markApplied(proposalId)
      await this.deps.clarificationRepository.save(applied)
      await this.commitWorkspaceChange(workspace, {
        kind: 'clarification-apply',
        subject: `closed ${clarificationId}`,
        userId,
        clarificationId,
        ...(proposalId ? { proposalId } : {}),
      })
      this.deps.eventBus?.publish({
        type: 'clarification.applied',
        workspaceId: clarification.workspaceId,
        clarificationId: clarification.id,
        ...(proposalId ? { proposalId } : {}),
        at: this.deps.clock.now(),
      })
      return applied
    })
  }

  /**
   * Stop a run waiting on this question, without giving the question up.
   *
   * The run carries on without the answer, so the question stops being an interrupt and stands on its own.
   * It is still pending, because it still wants answering,
   * and the step that reads answered ones will pick it up eventually.
   */
  async deferClarification(clarificationId: ClarificationId, userId: UserId): Promise<Clarification> {
    const clarification = await this.deps.clarificationRepository.load(clarificationId)
    return this.withLockedWorkspace(clarification.workspaceId, async (workspace) => {
      const deferred = clarification.defer()
      await this.deps.clarificationRepository.save(deferred)
      await this.commitWorkspaceChange(workspace, {
        kind: 'clarification-defer',
        subject: `deferred ${clarificationId}`,
        userId,
        clarificationId,
      })
      return deferred
    })
  }

  async skipClarification(
    clarificationId: ClarificationId,
    reason: string,
    userId: UserId,
  ): Promise<Clarification> {
    const clarification = await this.deps.clarificationRepository.load(clarificationId)
    return this.withLockedWorkspace(clarification.workspaceId, async (workspace) => {
      const skipped = clarification.markSkipped(userId, this.deps.clock.now())
      await this.deps.clarificationRepository.save(skipped)
      await this.commitWorkspaceChange(workspace, {
        kind: 'clarification-skip',
        subject: `skipped ${clarificationId}: ${reason}`,
        userId,
        clarificationId,
      })
      this.deps.eventBus?.publish({
        type: 'clarification.skipped',
        workspaceId: clarification.workspaceId,
        clarificationId: clarification.id,
        at: this.deps.clock.now(),
      })
      return skipped
    })
  }

  // Every HITL mutation runs serialised per workspace, with the workspace loaded.
  // Centralising the lock key and the load keeps that guard in one place.
  private withLockedWorkspace<T>(
    workspaceId: WorkspaceId,
    body: (workspace: Workspace) => Promise<T>,
  ): Promise<T> {
    return this.workspaceLock.run(workspaceId, async () => {
      const workspace = await this.deps.workspaceService.findById(workspaceId)
      return body(workspace)
    })
  }

  private async assertOperationsValid(
    workspaceId: WorkspaceId,
    operations: readonly GraphOperation[],
  ): Promise<void> {
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const snapshot = await this.deps.modelRepository.load(workspaceId)
    // A refusal is about errors, and style findings are never one, so the check skips them rather than wait on subedit inside the lock.
    const result = await this.deps.modelValidationService.validateOperations(snapshot, operations, workspace, { style: false })
    if (!result.ok)
      throw await this.buildRefusal(workspaceId, result.issues)
  }

  /**
   * The error that refuses a change for these issues.
   *
   * Names the pending proposal that would supply a node or edge the change says is missing,
   * since the usual cause is building on a proposal nobody has applied yet.
   */
  async buildRefusal(workspaceId: WorkspaceId, issues: readonly ValidationIssue[]): Promise<ValidationError> {
    const blame = await this.blameUnappliedProposal(workspaceId, issues)
    return new ValidationError(`${this.formatValidationErrors(issues)}${blame}`, issues)
  }

  /**
   * Name the pending proposal that would supply what is missing.
   *
   * A run often proposes new nodes and asks about them in the same breath,
   * so answering before applying fails on a node that does exist, just not yet.
   * A bare id leaves the reviewer to work that out, and they have no way to see which proposal holds it.
   */
  private async blameUnappliedProposal(
    workspaceId: WorkspaceId,
    issues: readonly ValidationIssue[],
  ): Promise<string> {
    const missing = issues.flatMap(issue => [...issue.message.matchAll(/"([^"]+)" not found/g)].map(match => match[1]!))
    if (missing.length === 0)
      return ''
    const pending = await this.deps.proposalRepository.list({ workspaceId, statuses: ['pending'] })
    for (const proposal of pending) {
      const introduced = JSON.stringify(proposal.operations)
      const supplied = missing.filter(id => introduced.includes(`"${id}"`))
      if (supplied.length > 0)
        return `. Proposal "${proposal.id}" adds ${supplied.join(', ')}, so apply it first`
    }
    return ''
  }

  private formatValidationErrors(issues: readonly ValidationIssue[]): string {
    const errors = issues.filter(issue => issue.severity === 'error')
    if (errors.length === 0)
      return 'Validation failed'
    return errors.map(issue => `[${issue.code}] ${issue.message}`).join('; ')
  }

  // Caller must hold the per-workspace lock. No-op when history/serializer deps weren't wired.
  private async commitWorkspaceChange(
    workspace: Workspace,
    message: CommitMessage,
    options: { syncModel: boolean } = { syncModel: false },
  ): Promise<void> {
    if (!this.deps.history || !this.deps.modelSerializer)
      return
    if (options.syncModel) {
      const snapshot = await this.deps.modelRepository.load(workspace.id)
      await this.deps.modelSerializer.write(workspace, snapshot)
    }
    const enriched = await enrichCommitAuthor(message, this.userDirectory)
    const sha = await this.deps.history.commit(workspace, enriched)
    this.deps.eventBus?.publish({
      type: 'history.committed',
      workspaceId: workspace.id,
      sha,
      at: this.deps.clock.now(),
    })
  }
}

/**
 * Refuses a resolution that takes a suggestion nobody wrote.
 * Left in, it would settle nothing, and the refusal would name the conflict rather than the missing suggestion.
 */
function assertSuggestionsExist(proposal: Proposal, resolutions: readonly ProposalConflictResolution[]): void {
  const missing = resolutions.filter(resolution => resolution.take === 'suggested'
    && !proposal.mergeSuggestions.some(suggestion => suggestion.key === resolution.key && suggestion.field === resolution.field))
  if (missing.length > 0)
    throw new ValidationError(`Proposal "${proposal.id}" holds no merge suggestion for ${missing.map(resolution => `${resolution.key} ${resolution.field}`).join(', ')}, so it cannot be taken.`)
}
