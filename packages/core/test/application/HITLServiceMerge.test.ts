import type { CommitMeta, CommitSha, GraphOperation, NodeId, NodeTypeId, SourceId, SourceReference, UserId } from '@braidhq/schema'
import type { Workspace } from '../../src/index.js'
import { FixedClock, makeNode, makeProposal, makeWorkspace, mintTestId } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import {
  InMemoryClarificationRepository,
  InMemoryModelRepository,
  InMemoryProposalRepository,
  InMemoryWorkspaceRepository,
} from '../../src/in-memory.js'
import { ConflictError, HITLService, ModelValidationService, PluginRegistry, ValidationError, WorkspaceService } from '../../src/index.js'
import { SpySerializer, SpyWorkspaceHistory } from '../helpers/doubles.js'

const USER = 'u-1' as UserId
const HEAD = 'b'.repeat(40) as CommitSha
const BASE = 'a'.repeat(40) as CommitSha

function ref(uri: string): SourceReference {
  return { sourceId: 'docs' as SourceId, location: { uri } }
}

// A context two documents both name, already applied from the first.
const held = makeNode('ctx.chat', { type: 'boundedContext' as NodeTypeId, name: 'Chat', description: 'Questions asked in conversation.', metadata: { sourceReferences: [ref('answers.md')] } })

function addsChat(description: string): GraphOperation[] {
  return [
    { operation: 'addNode', payload: { id: held.id, type: held.type, name: 'Chat', status: 'draft', description, metadata: { sourceReferences: [ref('threads.md')] } } },
    { operation: 'addNode', payload: { id: 'agg.thread' as NodeId, type: 'aggregate' as NodeTypeId, name: 'Thread', status: 'draft', metadata: { sourceReferences: [ref('threads.md')] } } },
    { operation: 'addEdge', payload: { id: 'edge.chat-thread' as never, type: 'contains' as never, fromNodeId: held.id, toNodeId: 'agg.thread' as NodeId } },
  ]
}

async function setup() {
  const history = new SpyWorkspaceHistory()
  history.listCommits.mockResolvedValue([{ sha: HEAD } as CommitMeta])
  const workspaceRepository = new InMemoryWorkspaceRepository()
  const workspace = makeWorkspace({ id: mintTestId('ws') }) as Workspace
  await workspaceRepository.save(workspace)
  const pluginRegistry = new PluginRegistry()
  const proposalRepository = new InMemoryProposalRepository()
  const modelRepository = new InMemoryModelRepository()
  await modelRepository.applyOperations(workspace.id, [{ operation: 'addNode', payload: held }])
  const service = new HITLService({
    proposalRepository,
    clarificationRepository: new InMemoryClarificationRepository(),
    modelRepository,
    modelValidationService: new ModelValidationService({ pluginRegistry }),
    workspaceService: new WorkspaceService({ workspaceRepository, pluginRegistry }),
    clock: new FixedClock(),
    history,
    modelSerializer: new SpySerializer(),
  })
  return { service, proposalRepository, modelRepository, history, workspaceId: workspace.id }
}

describe('HITLService merging a proposal onto the graph', () => {
  // Two documents read apart both add the same context, and the second still applies.
  it('applies a proposal that adds a node the graph already holds, joining its evidence', async () => {
    const { service, proposalRepository, modelRepository, workspaceId } = await setup()
    await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Questions asked in conversation.') }))

    const applied = await service.applyProposal('p-1' as never, USER)

    const graph = await modelRepository.load(workspaceId)
    expect(graph.nodes.map(node => node.id).sort()).toEqual(['agg.thread', 'ctx.chat'])
    expect(graph.nodes.find(node => node.id === held.id)?.metadata.sourceReferences).toEqual([ref('answers.md'), ref('threads.md')])
    expect(graph.edges.map(edge => edge.id)).toEqual(['edge.chat-thread'])
    // It records what it wrote and the commit it landed on, so its history reads true.
    expect(applied.operations.map(operation => operation.operation)).toEqual(['addNode', 'updateNode', 'addEdge'])
    expect(applied.baseCommit).toBe(HEAD)
  })

  it('refuses while a conflict is unsettled, leaving the graph and the proposal as they were', async () => {
    const { service, proposalRepository, modelRepository, workspaceId } = await setup()
    await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))

    await expect(service.applyProposal('p-1' as never, USER)).rejects.toThrow(ConflictError)
    expect((await modelRepository.load(workspaceId)).nodes).toEqual([held])
    expect((await proposalRepository.load('p-1' as never)).status).toBe('pending')
  })

  it('applies once each conflict has a value picked', async () => {
    const { service, proposalRepository, modelRepository, workspaceId } = await setup()
    await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))

    await service.applyProposal('p-1' as never, USER, [{ key: 'node:ctx.chat', field: 'description', take: 'proposed' }])
    expect((await modelRepository.load(workspaceId)).nodes.find(node => node.id === held.id)?.description).toBe('Threads of questions.')
  })

  it('measures an update against the graph at the commit it was written against', async () => {
    const { service, proposalRepository, history, workspaceId } = await setup()
    history.readGraphAtCommit.mockResolvedValue({ nodes: [{ ...held, description: 'Before.' }], edges: [] })
    await proposalRepository.save(makeProposal(workspaceId, {
      id: 'p-1',
      baseCommit: BASE,
      operations: [{ operation: 'updateNode', nodeId: held.id, patch: { description: 'Revised.' } }],
    }))

    const merged = await service.mergeOf('p-1' as never)
    expect(merged.conflicts).toEqual([{ key: 'node:ctx.chat', field: 'description', current: held.description, proposed: 'Revised.' }])
    expect(merged.headCommit).toBe(HEAD)
  })

  describe('merge suggestions', () => {
    it('keeps a suggestion for a conflicting field, commits it, and applies it when taken', async () => {
      const { service, proposalRepository, modelRepository, history, workspaceId } = await setup()
      await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))

      const suggested = await service.suggestMerge('p-1' as never, [{ key: 'node:ctx.chat', field: 'description', value: 'Questions, kept as threads.' }], { userId: USER, skillRunId: 'run-1' as never })
      expect(suggested.mergeSuggestions).toEqual([expect.objectContaining({ value: 'Questions, kept as threads.', skillRunId: 'run-1' })])
      // A run's write is filed generically, as its submits are.
      expect(history.commit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'proposal-suggest', userId: 'braid-skill' }))

      await service.applyProposal('p-1' as never, USER, [{ key: 'node:ctx.chat', field: 'description', take: 'suggested' }])
      expect((await modelRepository.load(workspaceId)).nodes.find(node => node.id === held.id)?.description).toBe('Questions, kept as threads.')
    })

    it('replaces an earlier suggestion for the same field, and files a person\'s write under their name', async () => {
      const { service, proposalRepository, history, workspaceId } = await setup()
      await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))
      await service.suggestMerge('p-1' as never, [{ key: 'node:ctx.chat', field: 'description', value: 'First.' }], { userId: USER })
      const second = await service.suggestMerge('p-1' as never, [{ key: 'node:ctx.chat', field: 'description', value: 'Second.' }], { userId: USER })
      expect(second.mergeSuggestions.map(item => item.value)).toEqual(['Second.'])
      expect(history.commit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: 'proposal-suggest', userId: USER }))
    })

    it('refuses a suggestion for a field the proposal does not conflict on', async () => {
      const { service, proposalRepository, workspaceId } = await setup()
      await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))
      await expect(service.suggestMerge('p-1' as never, [{ key: 'node:ctx.chat', field: 'name', value: 'Talk' }], { userId: USER })).rejects.toThrow(ValidationError)
    })

    it('refuses to take a suggestion nobody wrote, naming the missing suggestion', async () => {
      const { service, proposalRepository, workspaceId } = await setup()
      await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))
      await expect(service.applyProposal('p-1' as never, USER, [{ key: 'node:ctx.chat', field: 'description', take: 'suggested' }])).rejects.toThrow(/no merge suggestion/)
    })

    it('refuses a suggestion for a proposal already settled', async () => {
      const { service, proposalRepository, workspaceId } = await setup()
      await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', operations: addsChat('Threads of questions.') }))
      await service.rejectProposal('p-1' as never, 'no', USER)
      await expect(service.suggestMerge('p-1' as never, [{ key: 'node:ctx.chat', field: 'description', value: 'x' }], { userId: USER })).rejects.toThrow(ConflictError)
    })
  })
})
