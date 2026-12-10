import type { SkillRunId, UserId, WorkspaceId } from '@braidhq/schema'
import type { DraftOwner, Workspace } from '../../src/index.js'
import { ProposalChange, ProposalDraftOpen } from '@braidhq/schema'
import { FixedClock, makeProposal, makeWorkspace, mintTestId } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import {
  InMemoryClarificationRepository,
  InMemoryModelRepository,
  InMemoryProposalRepository,
  InMemoryWorkspaceEventBus,
  InMemoryWorkspaceRepository,
} from '../../src/in-memory.js'
import {
  ConflictError,
  HITLService,
  ModelValidationService,
  NotFoundError,
  PluginRegistry,
  ProposalDraftService,
  ProposalDraftStore,
  ValidationError,
  WorkspaceService,
} from '../../src/index.js'

const RUN = 'skill-run-1' as SkillRunId
const owner: DraftOwner = { runId: RUN }
const submitterId = 'u-1' as UserId
const fields = ProposalDraftOpen.parse({ rationale: 'Adds ordering.', generatedBy: 'ddd:extract' })

// Every node needs evidence, so the fixtures declare a missing role rather than cite a source.
const evidence = { missingRoles: ['code'] }

function change(raw: unknown): ProposalChange {
  return ProposalChange.parse(raw)
}

function addNode(id: string, metadata: object = evidence): ProposalChange {
  return change({ operation: 'addNode', payload: { id, type: 'aggregate', name: id, metadata } })
}

function addEdge(id: string, from: string, to: string): ProposalChange {
  return change({ operation: 'addEdge', payload: { id, type: 'contains', fromNodeId: from, toNodeId: to } })
}

async function setup() {
  const workspaceRepository = new InMemoryWorkspaceRepository()
  const workspace = makeWorkspace({ id: mintTestId('ws') }) as Workspace
  await workspaceRepository.save(workspace)
  const pluginRegistry = new PluginRegistry()
  const workspaceService = new WorkspaceService({ workspaceRepository, pluginRegistry })
  const proposalRepository = new InMemoryProposalRepository()
  const modelRepository = new InMemoryModelRepository()
  const modelValidationService = new ModelValidationService({ pluginRegistry })
  const eventBus = new InMemoryWorkspaceEventBus()
  const hitlService = new HITLService({
    proposalRepository,
    clarificationRepository: new InMemoryClarificationRepository(),
    modelRepository,
    modelValidationService,
    workspaceService,
    clock: new FixedClock(),
    eventBus,
  })
  const store = new ProposalDraftStore()
  const drafts = new ProposalDraftService({ hitlService, modelRepository, modelValidationService, workspaceService, store })
  const workspaceId: WorkspaceId = workspace.id
  const opened = await drafts.open({ workspaceId, owner, fields })
  return { drafts, store, workspaceId, draftId: opened.id, proposalRepository, modelRepository, eventBus }
}

describe('ProposalDraftService', () => {
  it('refuses an edge to a node neither the graph nor the draft holds, and keeps the draft as it was', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await drafts.put(workspaceId, draftId, owner, [addNode('n-order')])
    await expect(drafts.put(workspaceId, draftId, owner, [addEdge('e-1', 'n-order', 'n-missing')]))
      .rejects
      .toThrow(ValidationError)
    expect(drafts.get(workspaceId, draftId, owner).changes.map(held => held.key)).toEqual(['node:n-order'])
  })

  it('accepts a node and the edge that needs it in one call', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const written = await drafts.put(workspaceId, draftId, owner, [
      addNode('n-order'),
      addNode('n-line'),
      addEdge('e-1', 'n-order', 'n-line'),
    ])
    expect(written).toMatchObject({ keys: ['node:n-order', 'node:n-line', 'edge:e-1'], changeCount: 3 })
  })

  it('refuses to drop a node a held edge still needs, unless the edge goes in the same call', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await drafts.put(workspaceId, draftId, owner, [addNode('n-order'), addNode('n-line'), addEdge('e-1', 'n-order', 'n-line')])
    await expect(drafts.drop(workspaceId, draftId, owner, ['node:n-line'])).rejects.toThrow(ValidationError)
    const written = await drafts.drop(workspaceId, draftId, owner, ['node:n-line', 'edge:e-1'])
    expect(written.changeCount).toBe(1)
  })

  it('stores a write that leaves only warnings, and reports them', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const reference = { sourceId: 'spec', location: { uri: 'spec.md' } }
    const drifting = addNode('n-order', {
      sourceReferences: [reference],
      driftIssues: [{ id: 'd-1', description: 'The spec and the code disagree.', severity: 'warning', sourceReferences: [reference, reference], raisedAt: '2026-01-01T00:00:00.000Z' }],
    })
    const written = await drafts.put(workspaceId, draftId, owner, [drifting])
    expect(written.changeCount).toBe(1)
    expect(written.issues).toEqual([expect.objectContaining({ severity: 'warning', nodeId: 'n-order' })])
  })

  it('reports only the issues on what the call touched', async () => {
    const { drafts, workspaceId, draftId, modelRepository } = await setup()
    // A node already in the graph with no evidence fails validation on its own, whatever the draft does.
    // That is the graph's problem, already blocking, so a write cannot pass while it stands.
    // A warning elsewhere in the graph is the case to scope out.
    const reference = { sourceId: 'spec', location: { uri: 'spec.md' } }
    await modelRepository.applyOperations(workspaceId, [change({
      operation: 'addNode',
      payload: { id: 'n-elsewhere', type: 'aggregate', name: 'Elsewhere', metadata: { sourceReferences: [reference], driftIssues: [{ id: 'd-0', description: 'Old drift.', severity: 'warning', sourceReferences: [reference, reference], raisedAt: '2026-01-01T00:00:00.000Z' }] } },
    })])
    const written = await drafts.put(workspaceId, draftId, owner, [addNode('n-order')])
    expect(written.issues).toEqual([])
  })

  it('hides a draft from anyone but its owner', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const stranger: DraftOwner = { runId: 'skill-run-2' as SkillRunId }
    expect(() => drafts.get(workspaceId, draftId, stranger)).toThrow(NotFoundError)
    await expect(drafts.put(workspaceId, draftId, stranger, [addNode('n-order')])).rejects.toThrow(NotFoundError)
  })

  it('refuses to submit a draft with no changes', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await expect(drafts.submit(workspaceId, draftId, owner, submitterId)).rejects.toThrow(ValidationError)
  })

  it('submits as one pending proposal that keeps the draft id, and forgets the draft', async () => {
    const { drafts, workspaceId, draftId, proposalRepository, eventBus } = await setup()
    const created: string[] = []
    eventBus.subscribe(workspaceId, (event) => {
      if (event.type === 'proposal.created')
        created.push(event.proposalId)
    })
    await drafts.put(workspaceId, draftId, owner, [addNode('n-order')])
    const proposal = await drafts.submit(workspaceId, draftId, owner, submitterId)
    expect(proposal).toMatchObject({ id: draftId, status: 'pending', skillRunId: RUN, rationale: 'Adds ordering.' })
    expect((await proposalRepository.list({ workspaceId })).map(saved => saved.id)).toEqual([draftId])
    expect(created).toEqual([draftId])
    expect(() => drafts.get(workspaceId, draftId, owner)).toThrow(NotFoundError)
  })

  it('refuses to open a draft for a run that already proposed', async () => {
    const { drafts, workspaceId, proposalRepository } = await setup()
    const other: DraftOwner = { runId: 'skill-run-9' as SkillRunId }
    await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', skillRunId: 'skill-run-9' }))
    await expect(drafts.open({ workspaceId, owner: other, fields })).rejects.toThrow(ConflictError)
  })

  it('refuses a second open draft for the same owner', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await expect(drafts.open({ workspaceId, owner, fields })).rejects.toThrow(new RegExp(draftId))
  })

  it('applies concurrent writes to one draft one after the other', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await Promise.all([
      drafts.put(workspaceId, draftId, owner, [addNode('n-a')]),
      drafts.put(workspaceId, draftId, owner, [addNode('n-b')]),
    ])
    expect(drafts.get(workspaceId, draftId, owner).changes).toHaveLength(2)
  })

  it('discards only the drafts of the run that ended', async () => {
    const { drafts, store, workspaceId, draftId } = await setup()
    const other: DraftOwner = { runId: 'skill-run-2' as SkillRunId }
    const kept = await drafts.open({ workspaceId, owner: other, fields })
    const discarded = store.discardRun(RUN)
    expect(discarded.map(draft => draft.id)).toEqual([draftId])
    expect(() => drafts.get(workspaceId, draftId, owner)).toThrow(NotFoundError)
    expect(drafts.get(workspaceId, kept.id, other).id).toBe(kept.id)
  })

  it('leaves an existing graph node and edge alone when the draft removes them', async () => {
    const { drafts, workspaceId, draftId, modelRepository } = await setup()
    await modelRepository.applyOperations(workspaceId, [
      change({ operation: 'addNode', payload: { id: 'n-old', type: 'aggregate', name: 'Old', metadata: evidence } }),
      change({ operation: 'addNode', payload: { id: 'n-keep', type: 'aggregate', name: 'Keep', metadata: evidence } }),
      change({ operation: 'addEdge', payload: { id: 'e-old', type: 'contains', fromNodeId: 'n-old', toNodeId: 'n-keep' } }),
    ])
    const written = await drafts.put(workspaceId, draftId, owner, [change({ operation: 'removeNode', nodeId: 'n-old' })])
    expect(written.changeCount).toBe(1)
    expect((await modelRepository.load(workspaceId)).nodes).toHaveLength(2)
  })
})
