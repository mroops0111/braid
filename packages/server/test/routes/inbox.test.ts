import type { ClarificationStatus, InboxItem, User, WorkspaceId } from '@braidhq/schema'
import type { OpenAPIHono } from '@hono/zod-openapi'
import { makeClarification, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { buildTestApp } from '../helpers/buildApp.js'
import { fileProposal } from '../helpers/fileProposal.js'
import { asUser, asUserJson, buildMultiUserApp } from '../helpers/multiUser.js'
import { readJson } from '../helpers/readJson.js'

const workspaceId = 'test-ws' as WorkspaceId

interface InboxBody {
  items: InboxItem[]
  total: number
  counts: { clarifications: number, proposals: number }
}

async function proposeAs(app: OpenAPIHono, onWorkspace: WorkspaceId, submitter: User, nodeId: string): Promise<string> {
  const response = await fileProposal(app, onWorkspace, {
    operations: [{
      operation: 'addNode',
      payload: { type: 'command', name: nodeId, id: nodeId, metadata: { sourceReferences: [], missingRoles: ['code'] } },
    }],
    generatedBy: 'extract',
    rationale: `submitted by ${submitter.displayName}`,
  }, asUser(submitter.id).headers)
  expect(response.status).toBe(201)
  return (await readJson<{ id: string }>(response)).id
}

async function askAs(app: OpenAPIHono, onWorkspace: WorkspaceId, submitter: User, question: string): Promise<string> {
  const response = await app.request(`/workspaces/${onWorkspace}/clarifications`, asUserJson(submitter.id, 'POST', {
    question,
    candidates: [
      { description: 'merge', sourceReferences: [], proposedOperations: [] },
      { description: 'split', sourceReferences: [], proposedOperations: [] },
    ],
  }))
  expect(response.status).toBe(201)
  return (await readJson<{ id: string }>(response)).id
}

describe('GET /workspaces/:ws/inbox', () => {
  it('pages the queue, parked runs first and changes newest first, with counts for each kind', async () => {
    const { app, deps } = await buildTestApp()
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-1', skillRunId: 'r-1', answerMode: 'resumes' }))
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-2', skillRunId: 'r-1', answerMode: 'resumes' }))
    for (let index = 0; index < 22; index++)
      await deps.proposalRepository.save(makeProposal(workspaceId, { id: `p-${index}`, generatedAt: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z` }))

    const first = await readJson<InboxBody>(await app.request(`/workspaces/${workspaceId}/inbox`))
    const second = await readJson<InboxBody>(await app.request(`/workspaces/${workspaceId}/inbox?offset=20`))

    expect(first).toMatchObject({ total: 23, counts: { clarifications: 1, proposals: 22 } })
    expect(first.items).toHaveLength(20)
    expect(first.items.slice(0, 2).map(item => item.id)).toEqual(['r-1', 'p-21'])
    expect(first.items[1]).toMatchObject({ kind: 'proposal', record: { id: 'p-21', operations: expect.any(Array) } })
    expect(second.items.map(item => item.id)).toEqual(['p-2', 'p-1', 'p-0'])
  })

  it('keeps one kind when asked, while the counts still cover both', async () => {
    const { app, deps } = await buildTestApp()
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-1' }))
    await deps.proposalRepository.save(makeProposal(workspaceId, { id: 'p-1' }))

    const body = await readJson<InboxBody>(await app.request(`/workspaces/${workspaceId}/inbox?kind=clarifications`))

    expect(body).toMatchObject({ total: 1, items: [{ kind: 'question', id: 'ct-1' }], counts: { clarifications: 1, proposals: 1 } })
  })

  it('keeps only proposals when asked, while the counts still cover both', async () => {
    const { app, deps } = await buildTestApp()
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-1' }))
    await deps.proposalRepository.save(makeProposal(workspaceId, { id: 'p-1' }))

    const body = await readJson<InboxBody>(await app.request(`/workspaces/${workspaceId}/inbox?kind=proposals`))

    expect(body).toMatchObject({ total: 1, items: [{ kind: 'proposal', id: 'p-1' }], counts: { clarifications: 1, proposals: 1 } })
  })

  it('leaves out what no longer waits', async () => {
    const { app, deps } = await buildTestApp()
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-done', status: 'skipped' as ClarificationStatus }))

    const body = await readJson<InboxBody>(await app.request(`/workspaces/${workspaceId}/inbox`))

    expect(body).toEqual({ items: [], total: 0, counts: { clarifications: 0, proposals: 0 } })
  })

  it('refuses a guest, as the lists it is built from do', async () => {
    const { app, workspaceId: multiUserWorkspace, users } = await buildMultiUserApp()

    expect((await app.request(`/workspaces/${multiUserWorkspace}/inbox`, asUser(users.guest.id))).status).toBe(403)
  })
  describe('whose work it shows', () => {
    async function seeded(): Promise<{ app: OpenAPIHono, onWorkspace: WorkspaceId, users: Awaited<ReturnType<typeof buildMultiUserApp>>['users'], mine: string[], theirs: string[] }> {
      const { app, workspaceId: onWorkspace, users } = await buildMultiUserApp()
      const mine = [await askAs(app, onWorkspace, users.maintainer, 'maintainer question?'), await proposeAs(app, onWorkspace, users.maintainer, 'n-maint')]
      const theirs = [await askAs(app, onWorkspace, users.owner, 'owner question?'), await proposeAs(app, onWorkspace, users.owner, 'n-owner')]
      return { app, onWorkspace, users, mine, theirs }
    }

    async function idsFor(app: OpenAPIHono, path: string, user: User): Promise<string[]> {
      const response = await app.request(path, asUser(user.id))
      expect(response.status).toBe(200)
      return (await readJson<InboxBody>(response)).items.map(item => item.id).sort()
    }

    it('shows a member only their own work', async () => {
      const { app, onWorkspace, users, mine } = await seeded()

      expect(await idsFor(app, `/workspaces/${onWorkspace}/inbox`, users.maintainer)).toEqual([...mine].sort())
    })

    // Show All is the one way to read another person's unsettled work, and only workspace.manage holds it.
    it('still narrows a member who sends showAll=true', async () => {
      const { app, onWorkspace, users, mine } = await seeded()

      expect(await idsFor(app, `/workspaces/${onWorkspace}/inbox?showAll=true`, users.maintainer)).toEqual([...mine].sort())
    })

    it('shows a manager everyone\'s work with showAll=true', async () => {
      const { app, onWorkspace, users, mine, theirs } = await seeded()

      expect(await idsFor(app, `/workspaces/${onWorkspace}/inbox?showAll=true`, users.owner)).toEqual([...mine, ...theirs].sort())
    })

    it('narrows a manager who sends showAll=false', async () => {
      const { app, onWorkspace, users, theirs } = await seeded()

      expect(await idsFor(app, `/workspaces/${onWorkspace}/inbox?showAll=false`, users.owner)).toEqual([...theirs].sort())
    })
  })
})
