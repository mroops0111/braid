import type { ProposalId, SkillRunId } from '@braidhq/schema'
import type { DraftOwner, ProposalDraft } from '../domain/hitl/ProposalDraft.js'

/**
 * Where drafts are held, in this process only.
 *
 * A draft belongs to a run, and a run does not outlive the process, so there is nothing for a stored draft to come back to.
 * Shared between the draft service, which writes drafts, and the skill runner, which clears a run's drafts when it ends.
 */
export class ProposalDraftStore {
  private readonly drafts = new Map<ProposalId, ProposalDraft>()

  get(id: ProposalId): ProposalDraft | undefined {
    return this.drafts.get(id)
  }

  save(draft: ProposalDraft): void {
    this.drafts.set(draft.id, draft)
  }

  remove(id: ProposalId): void {
    this.drafts.delete(id)
  }

  findOpen(workspaceId: ProposalDraft['workspaceId'], owner: DraftOwner): ProposalDraft | undefined {
    return [...this.drafts.values()].find(draft => draft.workspaceId === workspaceId && draft.isOwnedBy(owner))
  }

  /** Forgets every draft the run left unsubmitted, and returns them so the run can be told what it lost. */
  discardRun(runId: SkillRunId): ProposalDraft[] {
    const owned = [...this.drafts.values()].filter(draft => draft.isOwnedBy({ runId }))
    for (const draft of owned)
      this.drafts.delete(draft.id)
    return owned
  }
}
