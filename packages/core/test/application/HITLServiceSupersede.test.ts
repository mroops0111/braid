import type { SkillRunId, SourceId, SourceUnitSha } from '@braidhq/schema'
import type { SourceUnitDigest, Workspace } from '../../src/index.js'
import { FixedClock, inertRunRepository, makeProposal, makeRunRecord, makeWorkspace, mintTestId } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import {
  InMemoryClarificationRepository,
  InMemoryModelRepository,
  InMemoryProposalRepository,
  InMemoryWorkspaceRepository,
} from '../../src/in-memory.js'
import { ConflictError, HITLService, ModelValidationService, PluginRegistry, WorkspaceService } from '../../src/index.js'

const SOURCE = 'docs' as SourceId
const NEW_RUN = 'skill-run-new' as SkillRunId

class FixedDigest implements SourceUnitDigest {
  async computeSha(): Promise<SourceUnitSha> {
    return 'b'.repeat(64) as SourceUnitSha
  }
}

async function setup() {
  const workspaceRepository = new InMemoryWorkspaceRepository()
  const workspace = makeWorkspace({ id: mintTestId('ws') }) as Workspace
  await workspaceRepository.save(workspace)
  const pluginRegistry = new PluginRegistry()
  const proposalRepository = new InMemoryProposalRepository()
  const service = new HITLService({
    proposalRepository,
    clarificationRepository: new InMemoryClarificationRepository(),
    modelRepository: new InMemoryModelRepository(),
    modelValidationService: new ModelValidationService({ pluginRegistry }),
    workspaceService: new WorkspaceService({ workspaceRepository, pluginRegistry }),
    clock: new FixedClock(),
    runRepository: {
      ...inertRunRepository(),
      listRecords: async () => [makeRunRecord({ runId: NEW_RUN, workspaceId: workspace.id, skillId: 'extract' as never, args: 'a.md' })],
    },
    unitLister: async () => [{ value: 'a.md', label: 'a.md', sourceId: SOURCE, sourceName: 'docs' }],
    sourceUnitDigest: new FixedDigest(),
  })
  return { service, proposalRepository, workspaceId: workspace.id }
}

describe('HITLService superseding', () => {
  // A unit re-read after it changed files a fresh proposal, which says everything the older one did about it.
  it('moves the older pending proposal from the same unit out of the queue, naming the newer one', async () => {
    const { service, proposalRepository, workspaceId } = await setup()
    await proposalRepository.save(makeProposal(workspaceId, {
      id: 'p-old',
      skillRunId: 'skill-run-old',
      generatedBy: 'extract',
      sourceUnits: [{ sourceId: SOURCE, path: 'a.md', sha: 'a'.repeat(64) as SourceUnitSha }],
    }))

    const newer = await service.submitProposal({ workspaceId, operations: [], rationale: 'again', skillRunId: NEW_RUN })

    const older = await proposalRepository.load('p-old' as never)
    expect(older.status).toBe('superseded')
    expect(older.supersededBy).toBe(newer.id)
    expect(newer.status).toBe('pending')
    // Superseded is not a decision, so nobody can apply or reject it afterwards.
    await expect(service.applyProposal(older.id, 'u-1' as never)).rejects.toBeInstanceOf(ConflictError)
  })
})
