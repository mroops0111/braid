import type { CommitMeta, CommitSha, SkillRunId, UserId, WorkspaceId } from '@braidhq/schema'
import type { DraftAuthor, Workspace, WorkspaceHistory } from '../../src/index.js'
import { ProposalChange, ProposalDraftCreate } from '@braidhq/schema'
import { FixedClock, makeEdge, makeProposal, makeWorkspace, mintTestId } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import {
  InMemoryClarificationRepository,
  InMemoryModelRepository,
  InMemoryProposalDraftRepository,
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
  ValidationError,
  WorkspaceService,
  WritingStyleService,
} from '../../src/index.js'

const RUN = 'skill-run-1' as SkillRunId
const author: DraftAuthor = { kind: 'run', runId: RUN, userId: 'u-1' as UserId }
// The fixture has no run records to read the skill from, so the draft names it as a person's would.
const fields = ProposalDraftCreate.parse({ rationale: 'Adds ordering.', generatedBy: 'ddd:extract' })

// Every node needs evidence, so the fixtures declare a missing role rather than cite a source.
const evidence = { missingRoles: ['code'] }
const reference = { sourceId: 'spec', location: { uri: 'spec.md' } }

function change(raw: unknown): ProposalChange {
  return ProposalChange.parse(raw)
}

function addNode(id: string, metadata: object = evidence): ProposalChange {
  return change({ operation: 'addNode', payload: { id, type: 'aggregate', name: id, metadata } })
}

function addEdge(id: string, from: string, to: string): ProposalChange {
  return change({ operation: 'addEdge', payload: { id, type: 'contains', fromNodeId: from, toNodeId: to } })
}

function drifting(id: string, driftId: string): ProposalChange {
  return addNode(id, {
    sourceReferences: [reference],
    driftIssues: [{ id: driftId, description: 'The spec and the code disagree.', severity: 'warning', sourceReferences: [reference, reference], raisedAt: '2026-01-01T00:00:00.000Z' }],
  })
}

async function setup(options: { writingStyle?: (pluginRegistry: PluginRegistry) => WritingStyleService, headCommit?: CommitSha } = {}) {
  const workspaceRepository = new InMemoryWorkspaceRepository()
  const workspace = makeWorkspace({ id: mintTestId('ws') }) as Workspace
  await workspaceRepository.save(workspace)
  const pluginRegistry = new PluginRegistry()
  const workspaceService = new WorkspaceService({ workspaceRepository, pluginRegistry })
  const proposalRepository = new InMemoryProposalRepository()
  const modelRepository = new InMemoryModelRepository()
  const writingStyle = options.writingStyle?.(pluginRegistry)
  const modelValidationService = new ModelValidationService({ pluginRegistry, ...(writingStyle ? { writingStyle } : {}) })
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
  const draftRepository = new InMemoryProposalDraftRepository()
  const drafts = new ProposalDraftService({
    hitlService,
    draftRepository,
    modelRepository,
    modelValidationService,
    workspaceService,
    ...(writingStyle ? { writingStyle } : {}),
    ...(options.headCommit ? { history: headAt(options.headCommit) } : {}),
  })
  const workspaceId: WorkspaceId = workspace.id
  const opened = await drafts.open({ workspaceId, author, fields })
  return { drafts, draftRepository, hitlService, workspaceId, draftId: opened.id, proposalRepository, modelRepository, eventBus }
}

// A history whose latest commit is `sha`, the one fact a draft reads from it.
function headAt(sha: CommitSha): Pick<WorkspaceHistory, 'listCommits'> {
  return { listCommits: async () => [{ sha } as CommitMeta] }
}

describe('ProposalDraftService', () => {
  it('refuses an edge to a node neither the graph nor the draft holds, and keeps the draft as it was', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await drafts.put(workspaceId, draftId, author, [addNode('n-order')])
    await expect(drafts.put(workspaceId, draftId, author, [addEdge('e-1', 'n-order', 'n-missing')])).rejects.toThrow(ValidationError)
    expect((await drafts.get(workspaceId, draftId, author)).changes.map(held => held.key)).toEqual(['node:n-order'])
  })

  it('accepts a node and the edge that needs it in one call', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const written = await drafts.put(workspaceId, draftId, author, [addNode('n-order'), addNode('n-line'), addEdge('e-1', 'n-order', 'n-line')])
    expect(written).toMatchObject({ keys: ['node:n-order', 'node:n-line', 'edge:e-1'], changeCount: 3 })
  })

  it('refuses to drop a node a held edge still needs, unless the edge goes in the same call', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await drafts.put(workspaceId, draftId, author, [addNode('n-order'), addNode('n-line'), addEdge('e-1', 'n-order', 'n-line')])
    await expect(drafts.drop(workspaceId, draftId, author, ['node:n-line'])).rejects.toThrow(ValidationError)
    expect((await drafts.drop(workspaceId, draftId, author, ['node:n-line', 'edge:e-1'])).changeCount).toBe(1)
  })

  // Content is checked as it is written but kept, so the caller corrects that one node rather than the batch it came in.
  it('keeps a change that breaks a content rule, reports it, and refuses to submit until it is fixed', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const written = await drafts.put(workspaceId, draftId, author, [addNode('n-good'), addNode('n-bare', {})])
    expect(written.changeCount).toBe(2)
    expect(written.issues).toEqual([expect.objectContaining({ code: 'evidence.no-source-or-missing-roles', severity: 'error', nodeId: 'n-bare' })])
    await expect(drafts.submit(workspaceId, draftId, author)).rejects.toThrow(ValidationError)

    const fixed = await drafts.put(workspaceId, draftId, author, [addNode('n-bare')])
    expect(fixed.issues).toEqual([])
    await expect(drafts.submit(workspaceId, draftId, author)).resolves.toBeDefined()
  })

  it('reports a warning on what the call touched', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const written = await drafts.put(workspaceId, draftId, author, [drifting('n-order', 'd-1')])
    expect(written.issues).toEqual([expect.objectContaining({ severity: 'warning', nodeId: 'n-order' })])
  })

  it('leaves out what was there before the call', async () => {
    const { drafts, workspaceId, draftId, modelRepository } = await setup()
    await modelRepository.applyOperations(workspaceId, [drifting('n-elsewhere', 'd-0')])
    expect((await drafts.put(workspaceId, draftId, author, [addNode('n-order')])).issues).toEqual([])
  })

  // An error the graph already held blocks the submit, so the caller hears of it before getting there.
  it('reports an error the graph already held on a write to the empty draft, and not again after', async () => {
    const { drafts, workspaceId, draftId, modelRepository } = await setup()
    await modelRepository.applyOperations(workspaceId, [change({ operation: 'addNode', payload: { id: 'n-bare-in-graph', type: 'aggregate', name: 'Bare' } })])
    const first = await drafts.put(workspaceId, draftId, author, [addNode('n-order')])
    expect(first.issues).toEqual([expect.objectContaining({ nodeId: 'n-bare-in-graph', severity: 'error' })])
    expect((await drafts.put(workspaceId, draftId, author, [addNode('n-line')])).issues).toEqual([])
  })

  // A stray edge refusing every write would lock the workspace, so it is reported instead and blocks only the submit.
  it('keeps a write to a graph that already holds an orphan edge, reports the orphan, and refuses to submit', async () => {
    const { drafts, workspaceId, draftId, modelRepository } = await setup()
    await modelRepository.applyOperations(workspaceId, [addNode('n-a')])
    const load = modelRepository.load.bind(modelRepository)
    modelRepository.load = async (id) => {
      const snapshot = await load(id)
      return { ...snapshot, edges: [...snapshot.edges, makeEdge('e-old', 'n-a', 'n-gone')] }
    }
    const first = await drafts.put(workspaceId, draftId, author, [addNode('n-order')])
    expect(first.changeCount).toBe(1)
    expect(first.issues).toEqual([expect.objectContaining({ code: 'edge.dangling-target', edgeId: 'e-old', severity: 'error' })])
    expect((await drafts.put(workspaceId, draftId, author, [addNode('n-line')])).issues).toEqual([])
    await expect(drafts.submit(workspaceId, draftId, author)).rejects.toThrow(ValidationError)
  })

  it('reports nothing for a drop that causes nothing new', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await drafts.put(workspaceId, draftId, author, [addNode('n-bare', {})])
    expect(await drafts.drop(workspaceId, draftId, author, ['node:n-bare'])).toEqual({ id: draftId, keys: ['node:n-bare'], changeCount: 0, issues: [] })
  })

  it('opens one draft when one author opens two at once', async () => {
    const { drafts, workspaceId } = await setup()
    const other: DraftAuthor = { kind: 'run', runId: 'skill-run-7' as SkillRunId, userId: 'u-1' as UserId }
    const results = await Promise.allSettled([
      drafts.open({ workspaceId, author: other, fields }),
      drafts.open({ workspaceId, author: other, fields }),
    ])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.any(ConflictError) })
  })

  it('refuses to keep an edge update the removal of one of its nodes would silently undo', async () => {
    const { drafts, workspaceId, draftId, modelRepository } = await setup()
    await modelRepository.applyOperations(workspaceId, [addNode('n-a'), addNode('n-b'), addEdge('e-1', 'n-a', 'n-b')])
    await expect(drafts.put(workspaceId, draftId, author, [
      change({ operation: 'updateEdge', edgeId: 'e-1', patch: { type: 'dependsOn' } }),
      change({ operation: 'removeNode', nodeId: 'n-a' }),
    ])).rejects.toThrow(/draft.edge-to-removed-node/)
  })

  it('hides a draft from anyone but its owner', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const stranger: DraftAuthor = { kind: 'run', runId: 'skill-run-2' as SkillRunId, userId: 'u-1' as UserId }
    await expect(drafts.get(workspaceId, draftId, stranger)).rejects.toThrow(NotFoundError)
    await expect(drafts.put(workspaceId, draftId, stranger, [addNode('n-order')])).rejects.toThrow(NotFoundError)
  })

  it('submits as one pending proposal that keeps the draft id, and forgets the draft', async () => {
    const { drafts, workspaceId, draftId, proposalRepository, eventBus } = await setup()
    const created: string[] = []
    eventBus.subscribe(workspaceId, (event) => {
      if (event.type === 'proposal.created')
        created.push(event.proposalId)
    })
    await drafts.put(workspaceId, draftId, author, [addNode('n-order')])
    const proposal = await drafts.submit(workspaceId, draftId, author)
    expect(proposal.toData()).toMatchObject({ id: draftId, status: 'pending', skillRunId: RUN, owner: 'u-1', rationale: 'Adds ordering.' })
    expect((await proposalRepository.list({ workspaceId })).map(saved => saved.id)).toEqual([draftId])
    expect(created).toEqual([draftId])
    await expect(drafts.get(workspaceId, draftId, author)).rejects.toThrow(NotFoundError)
  })

  // The graph a draft was written against is what a later merge compares the graph as it stands with.
  it('files the proposal against the commit its draft was opened at', async () => {
    const head = 'a'.repeat(40) as CommitSha
    const { drafts, workspaceId, draftId } = await setup({ headCommit: head })
    await drafts.put(workspaceId, draftId, author, [addNode('n-order')])
    expect((await drafts.submit(workspaceId, draftId, author)).baseCommit).toBe(head)
  })

  it('refuses to open a draft for a run that already proposed', async () => {
    const { drafts, workspaceId, proposalRepository } = await setup()
    const other: DraftAuthor = { kind: 'run', runId: 'skill-run-9' as SkillRunId, userId: 'u-1' as UserId }
    await proposalRepository.save(makeProposal(workspaceId, { id: 'p-1', skillRunId: 'skill-run-9' }))
    await expect(drafts.open({ workspaceId, author: other, fields })).rejects.toThrow(ConflictError)
  })

  it('refuses a second open draft for the same owner, and opens one once the first is discarded', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await expect(drafts.open({ workspaceId, author, fields })).rejects.toThrow(new RegExp(draftId))
    await drafts.discard(workspaceId, draftId, author)
    await expect(drafts.open({ workspaceId, author, fields })).resolves.toBeDefined()
  })

  it('applies concurrent writes to one draft one after the other', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    await Promise.all([
      drafts.put(workspaceId, draftId, author, [addNode('n-a')]),
      drafts.put(workspaceId, draftId, author, [addNode('n-b')]),
    ])
    expect((await drafts.get(workspaceId, draftId, author)).changes).toHaveLength(2)
  })

  it('discards only the drafts of the run that ended, and names those that held changes', async () => {
    const { drafts, workspaceId, draftId } = await setup()
    const other: DraftAuthor = { kind: 'run', runId: 'skill-run-2' as SkillRunId, userId: 'u-1' as UserId }
    const kept = await drafts.open({ workspaceId, author: other, fields })
    await drafts.put(workspaceId, draftId, author, [addNode('n-a')])
    expect(await drafts.discardRun(RUN)).toEqual([{ id: draftId, changeCount: 1 }])
    await expect(drafts.get(workspaceId, draftId, author)).rejects.toThrow(NotFoundError)
    expect((await drafts.get(workspaceId, kept.id, other)).id).toBe(kept.id)
  })

  // The run's end can arrive while its last call is still being handled.
  it('waits for a write in flight before discarding, so the draft cannot come back after it', async () => {
    const { drafts, draftRepository, workspaceId, draftId } = await setup()
    const writing = drafts.put(workspaceId, draftId, author, [addNode('n-a')])
    const discarded = await drafts.discardRun(RUN)
    await writing
    expect(discarded).toEqual([{ id: draftId, changeCount: 1 }])
    expect(await draftRepository.find(draftId)).toBeUndefined()
  })

  // An open still checking for a held draft when the run ends would otherwise save one after the discard listed none.
  it('waits for an open in flight before discarding, so its draft cannot outlive the run', async () => {
    const { drafts, draftRepository, workspaceId } = await setup()
    const ending = 'skill-run-ending' as SkillRunId
    const late: DraftAuthor = { kind: 'run', runId: ending, userId: 'u-1' as UserId }
    let release: () => void = () => {}
    const checked = new Promise<void>((resolve) => {
      const findOpen = draftRepository.findOpen.bind(draftRepository)
      draftRepository.findOpen = async (...args) => {
        resolve()
        await new Promise<void>((resume) => {
          release = resume
        })
        return findOpen(...args)
      }
    })
    const opening = drafts.open({ workspaceId, author: late, fields })
    await checked
    const discarding = drafts.discardRun(ending)
    release()
    const opened = await opening
    expect(await discarding).toEqual([])
    expect(await draftRepository.find(opened.id)).toBeUndefined()
  })

  // The check that the run may submit is read before the open takes its turn, so the run can end while it is read.
  it('refuses an open that was checking the run when the run ended, so no draft outlives it', async () => {
    const { drafts, draftRepository, hitlService, workspaceId } = await setup()
    const ending = 'skill-run-ending' as SkillRunId
    const late: DraftAuthor = { kind: 'run', runId: ending, userId: 'u-1' as UserId }
    let release: () => void = () => {}
    const checking = new Promise<void>((resolve) => {
      const assertRunMaySubmit = hitlService.assertRunMaySubmit.bind(hitlService)
      hitlService.assertRunMaySubmit = async (...args) => {
        resolve()
        await new Promise<void>((resume) => {
          release = resume
        })
        return assertRunMaySubmit(...args)
      }
    })
    const opening = drafts.open({ workspaceId, author: late, fields })
    await checking
    expect(await drafts.discardRun(ending)).toEqual([])
    release()
    await expect(opening).rejects.toThrow(ConflictError)
    expect(await draftRepository.findOpen(workspaceId, late)).toBeUndefined()
  })

  it('does not report a draft as lost when a submit in flight filed it', async () => {
    const { drafts, workspaceId, draftId, proposalRepository } = await setup()
    await drafts.put(workspaceId, draftId, author, [addNode('n-a')])
    const submitting = drafts.submit(workspaceId, draftId, author)
    expect(await drafts.discardRun(RUN)).toEqual([])
    await submitting
    expect((await proposalRepository.list({ workspaceId })).map(saved => saved.id)).toEqual([draftId])
  })
})

describe('ProposalDraftService with a writing style', () => {
  // A checker that fixes one spacing slip and reports one rewrite, standing in for subedit.
  const spacing = (pluginRegistry: PluginRegistry) => new WritingStyleService({
    pluginRegistry,
    checker: {
      review: async (_config, documents, { fix }) => ({
        fixed: new Map(fix ? documents.map(document => [document.key, document.text.replace('MCP協定', 'MCP 協定')]) : []),
        findings: [],
      }),
    },
  })

  function described(id: string, description: string): ProposalChange {
    return change({ operation: 'addNode', payload: { id, type: 'aggregate', name: id, description, metadata: evidence } })
  }

  it('holds a put\'s descriptions with the style\'s mechanical fixes applied', async () => {
    const { drafts, workspaceId, draftId } = await setup({ writingStyle: spacing })
    await drafts.put(workspaceId, draftId, author, [described('n-order', '使用MCP協定。'), described('n-line', 'Holds lines.')])
    const held = (await drafts.get(workspaceId, draftId, author)).changes.map(({ change: put }) => put)
    expect(held).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ id: 'n-order', description: '使用MCP 協定。' }) }),
      expect.objectContaining({ payload: expect.objectContaining({ id: 'n-line', description: 'Holds lines.' }) }),
    ])
  })

  it('names each change whose description it fixed, and only those', async () => {
    const { drafts, workspaceId, draftId } = await setup({ writingStyle: spacing })
    const written = await drafts.put(workspaceId, draftId, author, [described('n-order', '使用MCP協定。'), described('n-line', 'Holds lines.')])
    expect(written.issues).toEqual([expect.objectContaining({ code: 'style.fixed', severity: 'info', nodeId: 'n-order' })])
  })

  it('fixes a description stored while the style could not run, on the next put or at submit', async () => {
    let up = false
    const flaky = (pluginRegistry: PluginRegistry) => new WritingStyleService({
      pluginRegistry,
      checker: {
        review: async (_config, documents, { fix }) => {
          if (!up)
            throw new Error('subedit is still downloading')
          return { fixed: new Map(fix ? documents.map(document => [document.key, document.text.replace('MCP協定', 'MCP 協定')]) : []), findings: [] }
        },
      },
    })
    const { drafts, workspaceId, draftId } = await setup({ writingStyle: flaky })
    const stored = await drafts.put(workspaceId, draftId, author, [described('n-order', '使用MCP協定。')])
    expect(stored.issues).toEqual([expect.objectContaining({ code: 'style.unavailable' })])

    up = true
    const healed = await drafts.put(workspaceId, draftId, author, [described('n-line', 'Holds lines.')])
    expect(healed.issues).toEqual([expect.objectContaining({ code: 'style.fixed', nodeId: 'n-order' })])
    const proposal = await drafts.submit(workspaceId, draftId, author)
    expect(proposal.operations).toEqual(expect.arrayContaining([expect.objectContaining({ payload: expect.objectContaining({ id: 'n-order', description: '使用MCP 協定。' }) })]))
  })

  it('fixes at submit what no put after the outage reached', async () => {
    let up = false
    const flaky = (pluginRegistry: PluginRegistry) => new WritingStyleService({
      pluginRegistry,
      checker: {
        review: async (_config, documents, { fix }) => {
          if (!up)
            throw new Error('subedit is still downloading')
          return { fixed: new Map(fix ? documents.map(document => [document.key, document.text.replace('MCP協定', 'MCP 協定')]) : []), findings: [] }
        },
      },
    })
    const { drafts, workspaceId, draftId } = await setup({ writingStyle: flaky })
    await drafts.put(workspaceId, draftId, author, [described('n-order', '使用MCP協定。')])

    up = true
    const proposal = await drafts.submit(workspaceId, draftId, author)
    expect(proposal.operations[0]).toMatchObject({ payload: { description: '使用MCP 協定。' } })
  })

  it('reports what needs a rewrite as a warning, and still keeps and files the change', async () => {
    const rewrite = (pluginRegistry: PluginRegistry) => new WritingStyleService({
      pluginRegistry,
      checker: {
        review: async (_config, documents) => ({
          fixed: new Map(),
          findings: documents.map(document => ({ key: document.key, rule: 'missing-section', message: 'The aggregate template lists Lifecycle.', line: 1 })),
        }),
      },
    })
    const { drafts, workspaceId, draftId } = await setup({ writingStyle: rewrite })
    const written = await drafts.put(workspaceId, draftId, author, [described('n-order', 'Holds orders.')])
    expect(written.issues).toEqual([expect.objectContaining({ code: 'style.missing-section', severity: 'warning', nodeId: 'n-order' })])
    await expect(drafts.submit(workspaceId, draftId, author)).resolves.toBeDefined()
  })

  it('files the fixed text with the proposal', async () => {
    const { drafts, workspaceId, draftId } = await setup({ writingStyle: spacing })
    await drafts.put(workspaceId, draftId, author, [described('n-order', '使用MCP協定。')])
    const proposal = await drafts.submit(workspaceId, draftId, author)
    expect(proposal.operations[0]).toMatchObject({ payload: { description: '使用MCP 協定。' } })
  })
})
