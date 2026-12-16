import type { ProposalId, SkillRunId, WorkspaceId } from '@braidhq/schema'
import type { DraftAuthor, ProposalDraft } from './ProposalDraft.js'

/**
 * Where drafts are kept while they are written.
 *
 * A draft belongs to a run or to a person, and is gone once submitted or discarded.
 */
export interface ProposalDraftRepository {
  find: (draftId: ProposalId) => Promise<ProposalDraft | undefined>
  /** The draft this author has open in the workspace, since an author holds one at a time. */
  findOpen: (workspaceId: WorkspaceId, author: DraftAuthor) => Promise<ProposalDraft | undefined>
  listByRun: (runId: SkillRunId) => Promise<ProposalDraft[]>
  save: (draft: ProposalDraft) => Promise<void>
  remove: (draftId: ProposalId) => Promise<void>
}
