import type { ProposalId, SkillRunId, WorkspaceId } from '@braidhq/schema'
import type { DraftAuthor, ProposalDraft } from '../../domain/hitl/ProposalDraft.js'
import type { ProposalDraftRepository } from '../../domain/hitl/ProposalDraftRepository.js'
import { runOf } from '../../domain/hitl/ProposalDraft.js'
import { InMemoryKeyedStore } from './InMemoryKeyedStore.js'

/**
 * Drafts held in this process.
 *
 * Also the one the server runs with, since a draft belongs to a run and a run does not outlive the process.
 */
export class InMemoryProposalDraftRepository implements ProposalDraftRepository {
  private readonly store = new InMemoryKeyedStore<ProposalId, ProposalDraft>('Draft')

  async find(draftId: ProposalId): Promise<ProposalDraft | undefined> {
    return this.store.find(draftId)
  }

  async findOpen(workspaceId: WorkspaceId, author: DraftAuthor): Promise<ProposalDraft | undefined> {
    return this.store.listAll().find(draft => draft.workspaceId === workspaceId && draft.isOwnedBy(author))
  }

  async listByRun(runId: SkillRunId): Promise<ProposalDraft[]> {
    return this.store.listAll().filter(draft => runOf(draft.author) === runId)
  }

  async save(draft: ProposalDraft): Promise<void> {
    this.store.set(draft.id, draft)
  }

  async remove(draftId: ProposalId): Promise<void> {
    if (this.store.has(draftId))
      this.store.remove(draftId)
  }
}
