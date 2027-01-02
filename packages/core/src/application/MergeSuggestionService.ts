import type { ProposalId, RunRecord, SkillId, SkillRunId, UserId, WorkspaceId } from '@braidhq/schema'
import type { OntologyMergeSuggestionBinding } from '../domain/plugin/OntologyPlugin.js'
import type { PluginRegistry } from '../domain/plugin/PluginRegistry.js'
import type { RunRepository } from '../domain/skill/RunRepository.js'
import type { SkillRunner } from '../domain/skill/SkillRunner.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import type { HITLService, ProposalMergeSuggestionInput, SuggestionAuthor } from './HITLService.js'
import type { WorkspaceService } from './WorkspaceService.js'
import { ProposalSuggestibleField } from '@braidhq/schema'
import { ConflictError, ForbiddenError, ValidationError } from '../domain/errors.js'

export interface MergeSuggestionServiceDeps {
  hitlService: Pick<HITLService, 'mergeOf' | 'suggestMerge'>
  pluginRegistry: PluginRegistry
  workspaceService: WorkspaceService
  runRepository: RunRepository
  /** Absent, nothing can start the skill, so no proposal offers a suggestion. */
  skillRunner?: SkillRunner
}

/** Where a proposal stands with the ontology's merge skill. */
export interface MergeSuggestionStanding {
  /** The skill the ontology names for writing merge suggestions, when it names one and runs can start. */
  readonly skillId?: SkillId
  /** Whether a run of it is writing suggestions for this proposal now. */
  readonly running: boolean
}

/**
 * The ontology's skill that writes a pending proposal's conflicting prose fields into one.
 *
 * Which skill that is, whether one is running for a proposal, and which runs may write a suggestion,
 * are each answered here and nowhere else.
 */
export class MergeSuggestionService {
  constructor(private readonly deps: MergeSuggestionServiceDeps) {}

  async standing(workspaceId: WorkspaceId, proposalId: ProposalId): Promise<MergeSuggestionStanding> {
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const binding = this.bindingFor(workspace)
    if (!binding)
      return { running: false }
    return { skillId: binding.skillId, running: (await this.runningFor(workspace, binding, proposalId)) !== undefined }
  }

  /** The skill a person must be allowed to run to start a suggestion, for the route's permission check. */
  async skillFor(workspaceId: WorkspaceId): Promise<SkillId | undefined> {
    return this.bindingFor(await this.deps.workspaceService.findById(workspaceId))?.skillId
  }

  /**
   * Starts the skill pointed at the proposal.
   * Refused while one is already writing for it, so a second press costs nothing.
   */
  async start(workspaceId: WorkspaceId, proposalId: ProposalId, options: { startedBy: UserId, callerToken?: string }): Promise<SkillRunId> {
    const workspace = await this.deps.workspaceService.findById(workspaceId)
    const binding = this.bindingFor(workspace)
    if (!binding || !this.deps.skillRunner)
      throw new ValidationError('This workspace\'s ontology names no skill that writes merge suggestions.')
    const { conflicts } = await this.deps.hitlService.mergeOf(proposalId)
    if (!conflicts.some(conflict => ProposalSuggestibleField.safeParse(conflict.field).success))
      throw new ValidationError(`Proposal "${proposalId}" has no conflicting name or description to write into one.`)
    const running = await this.runningFor(workspace, binding, proposalId)
    if (running)
      throw new ConflictError(`Run "${running.runId}" is already writing merge suggestions for proposal "${proposalId}".`)
    return this.deps.skillRunner.start(workspace, binding.skillId, binding.argsFor(proposalId), options)
  }

  /** Keeps what a person or a permitted run wrote. */
  async write(workspaceId: WorkspaceId, proposalId: ProposalId, suggestions: readonly ProposalMergeSuggestionInput[], author: SuggestionAuthor): Promise<void> {
    if (author.skillRunId) {
      const workspace = await this.deps.workspaceService.findById(workspaceId)
      const record = (await this.deps.runRepository.listRecords(workspace)).find(item => item.runId === author.skillRunId)
      if (!record || !this.runMayWrite(record, this.bindingFor(workspace), proposalId))
        throw new ForbiddenError(`Run "${author.skillRunId}" was not started to write merge suggestions for proposal "${proposalId}".`)
    }
    await this.deps.hitlService.suggestMerge(proposalId, suggestions, author)
  }

  /**
   * Whether a run may write suggestions onto this proposal.
   *
   * Only a run of the ontology's merge skill started for this proposal may.
   * A run reading untrusted documents then cannot put words in front of a reviewer, for a proposal it was never pointed at.
   * A conversation carried on from the proposal's own run would be a second case, added here.
   */
  private runMayWrite(record: RunRecord, binding: OntologyMergeSuggestionBinding | undefined, proposalId: ProposalId): boolean {
    return binding !== undefined && record.skillId === binding.skillId && record.args === binding.argsFor(proposalId)
  }

  private bindingFor(workspace: Workspace): OntologyMergeSuggestionBinding | undefined {
    if (!this.deps.skillRunner)
      return undefined
    return this.deps.pluginRegistry.findOntology(workspace.productManifest.ontologyId)?.mergeSuggestion
  }

  private async runningFor(workspace: Workspace, binding: OntologyMergeSuggestionBinding, proposalId: ProposalId): Promise<RunRecord | undefined> {
    const runner = this.deps.skillRunner
    if (!runner)
      return undefined
    const records = await this.deps.runRepository.listRecords(workspace)
    return records.find(record => this.runMayWrite(record, binding, proposalId) && runner.isActive(record.runId))
  }
}
