import type { SkillRunId, SourceId, SourceUnitSha } from '@braidhq/schema'
import type { ModelSerializer, SkillRegistry, SourceUnitDigest, Workspace } from '../../src/index.js'
import { FixedClock, inertRunRepository, makeProposal, makeRunRecord, makeSkillManifest, makeWorkspace, mintTestId } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import {
  InMemoryClarificationRepository,
  InMemoryModelRepository,
  InMemoryProposalRepository,
  InMemoryWorkspaceRepository,
} from '../../src/in-memory.js'
import { ConflictError, HITLService, ModelValidationService, PluginRegistry, WorkspaceService } from '../../src/index.js'
import { SpyWorkspaceHistory } from '../helpers/doubles.js'

const SOURCE = 'docs' as SourceId
const NEW_RUN = 'skill-run-new' as SkillRunId

const inertSerializer: ModelSerializer = {
  write: async () => {},
  read: async () => null,
  exists: async () => false,
}

class FixedDigest implements SourceUnitDigest {
  async computeSha(): Promise<SourceUnitSha> {
    return 'b'.repeat(64) as SourceUnitSha
  }
}

async function setup(options: { restatesUnit?: boolean } = {}) {
  const extract = makeSkillManifest({ id: 'extract', restatesUnit: options.restatesUnit ?? true })
  const skillRegistry: SkillRegistry = {
    list: async () => [extract],
    find: async () => extract,
    get: async () => extract,
  }
  const history = new SpyWorkspaceHistory()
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
    skillRegistry,
    history,
    modelSerializer: inertSerializer,
  })
  return { service, proposalRepository, history, workspaceId: workspace.id }
}

function olderFromSameUnit(workspaceId: Workspace['id']) {
  return makeProposal(workspaceId, {
    id: 'p-old',
    skillRunId: 'skill-run-old',
    generatedBy: 'extract',
    sourceUnits: [{ sourceId: SOURCE, path: 'a.md', sha: 'a'.repeat(64) as SourceUnitSha }],
  })
}

describe('HITLService superseding', () => {
  // A unit re-read after it changed files a fresh proposal, which says everything the older one did about it.
  it('moves the older pending proposal from the same unit out of the queue, naming the newer one', async () => {
    const { service, proposalRepository, workspaceId } = await setup()
    await proposalRepository.save(olderFromSameUnit(workspaceId))

    const newer = await service.submitProposal({ workspaceId, operations: [], rationale: 'again', skillRunId: NEW_RUN })

    const older = await proposalRepository.load('p-old' as never)
    expect(older.status).toBe('superseded')
    expect(older.supersededBy).toBe(newer.id)
    expect(newer.status).toBe('pending')
    // Superseded is not a decision, so nobody can apply or reject it afterwards.
    await expect(service.applyProposal(older.id, 'u-1' as never)).rejects.toThrow(`replaced by "${newer.id}"`)
    await expect(service.rejectProposal(older.id, 'late', 'u-1' as never)).rejects.toBeInstanceOf(ConflictError)
  })

  it('names the superseded proposals in the submit commit', async () => {
    const { service, proposalRepository, history, workspaceId } = await setup()
    await proposalRepository.save(olderFromSameUnit(workspaceId))

    const newer = await service.submitProposal({ workspaceId, operations: [], rationale: 'again', skillRunId: NEW_RUN })

    expect(history.commit.mock.calls[0]![1].subject).toBe(`submitted ${newer.id}, superseding p-old`)
  })

  // A skill that files only what changed leaves work in the older proposal the newer one does not repeat.
  it('leaves the older proposal pending when the skill does not declare it restates the unit', async () => {
    const { service, proposalRepository, workspaceId } = await setup({ restatesUnit: false })
    await proposalRepository.save(olderFromSameUnit(workspaceId))

    await service.submitProposal({ workspaceId, operations: [], rationale: 'again', skillRunId: NEW_RUN })

    expect((await proposalRepository.load('p-old' as never)).status).toBe('pending')
  })
})
