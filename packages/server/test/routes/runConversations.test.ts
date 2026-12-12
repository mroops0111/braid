import type { SessionGroup } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { fileProposal } from '../helpers/fileProposal.js'
import { asUser, asUserJson, buildMultiUserApp } from '../helpers/multiUser.js'
import { readJson } from '../helpers/readJson.js'
import { seedRuns } from '../helpers/runs.js'

interface ConversationPage {
  items: SessionGroup[]
  total: number
}

const at = (minute: number): string => `2026-05-21T10:${String(minute).padStart(2, '0')}:00.000Z`

describe('GET /workspaces/:ws/runs/conversations', () => {
  it('pages whole conversations newest first, each with every run it holds', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    await seedRuns(workspaceRootPath, workspaceId, [
      ...Array.from({ length: 21 }, (_, index) => ({ runId: `run-${index}`, startedBy: users.owner.id, sessionId: `sess-${index}`, startedAt: at(index) })),
      { runId: 'run-0b', startedBy: users.owner.id, sessionId: 'sess-0', startedAt: at(30) },
    ])

    const first = await readJson<ConversationPage>(await app.request(`/workspaces/${workspaceId}/runs/conversations`, asUser(users.owner.id)))
    const rest = await readJson<ConversationPage>(await app.request(`/workspaces/${workspaceId}/runs/conversations?offset=20`, asUser(users.owner.id)))

    expect(first.total).toBe(21)
    expect(first.items).toHaveLength(20)
    expect(first.items[0]).toMatchObject({ groupId: 'sess-0', records: [{ runId: 'run-0' }, { runId: 'run-0b' }] })
    expect(rest.items.map(group => group.groupId)).toEqual(['sess-1'])
  })

  it('finds conversations by what was asked, including ones not on the first page', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    await seedRuns(workspaceRootPath, workspaceId, [
      { runId: 'run-a', startedBy: users.owner.id, sessionId: 'sess-a', args: 'How are orders voided?', startedAt: at(1) },
      { runId: 'run-b', startedBy: users.owner.id, sessionId: 'sess-b', args: 'Something else', startedAt: at(2) },
    ])

    const body = await readJson<ConversationPage>(await app.request(`/workspaces/${workspaceId}/runs/conversations?q=VOIDED&limit=1`, asUser(users.owner.id)))

    expect(body).toMatchObject({ total: 1, items: [{ groupId: 'sess-a' }] })
  })

  // The list shows a mention as its node's name, so that name is what a reader types to find it.
  it('finds a conversation by the name of a node it mentions', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    const filed = await fileProposal(app, workspaceId, {
      operations: [{
        operation: 'addNode',
        payload: { type: 'command', name: 'Void Order', id: 'n-void', metadata: { sourceReferences: [], missingRoles: ['code'] } },
      }],
      generatedBy: 'extract',
      rationale: 'name a node to mention',
    }, asUser(users.owner.id).headers)
    const { id } = await readJson<{ id: string }>(filed)
    expect((await app.request(`/workspaces/${workspaceId}/proposals/${id}/apply`, asUserJson(users.owner.id, 'POST', { userId: users.owner.id }))).status).toBe(200)
    await seedRuns(workspaceRootPath, workspaceId, [
      { runId: 'run-a', startedBy: users.owner.id, sessionId: 'sess-a', args: 'Explain @node:n-void', startedAt: at(1) },
      { runId: 'run-b', startedBy: users.owner.id, sessionId: 'sess-b', args: 'Something else', startedAt: at(2) },
    ])

    const body = await readJson<ConversationPage>(await app.request(`/workspaces/${workspaceId}/runs/conversations?q=void%20order`, asUser(users.owner.id)))

    expect(body).toMatchObject({ total: 1, items: [{ groupId: 'sess-a' }] })
  })

  it('keeps only one skill\'s conversations when asked', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    await seedRuns(workspaceRootPath, workspaceId, [{ runId: 'run-a', startedBy: users.owner.id, sessionId: 'sess-a' }])

    const body = await readJson<ConversationPage>(await app.request(`/workspaces/${workspaceId}/runs/conversations?skillId=other:skill`, asUser(users.owner.id)))

    expect(body).toEqual({ items: [], total: 0 })
  })

  it('leaves out conversations the caller may not read', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    await seedRuns(workspaceRootPath, workspaceId, [
      { runId: 'run-owner', startedBy: users.owner.id, sessionId: 'sess-owner' },
      { runId: 'run-maintainer', startedBy: users.maintainer.id, sessionId: 'sess-maintainer' },
    ])

    const body = await readJson<ConversationPage>(await app.request(`/workspaces/${workspaceId}/runs/conversations`, asUser(users.maintainer.id)))

    expect(body.items.map(group => group.groupId)).toEqual(['sess-maintainer'])
  })
})

describe('GET /workspaces/:ws/runs/conversations/:groupId', () => {
  it('returns one conversation, and reports another person\'s as absent', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    await seedRuns(workspaceRootPath, workspaceId, [
      { runId: 'run-owner', startedBy: users.owner.id, sessionId: 'sess-owner' },
    ])

    const own = await app.request(`/workspaces/${workspaceId}/runs/conversations/sess-owner`, asUser(users.owner.id))
    const other = await app.request(`/workspaces/${workspaceId}/runs/conversations/sess-owner`, asUser(users.maintainer.id))

    expect(await readJson<SessionGroup>(own)).toMatchObject({ groupId: 'sess-owner', records: [{ runId: 'run-owner' }] })
    expect(other.status).toBe(404)
  })

  it('finds a conversation by any run in it, as a new one is known before its session is', async () => {
    const { app, workspaceId, workspaceRootPath, users } = await buildMultiUserApp()
    await seedRuns(workspaceRootPath, workspaceId, [
      { runId: 'run-first', startedBy: users.owner.id, sessionId: 'sess-a', startedAt: at(1) },
      { runId: 'run-next', startedBy: users.owner.id, sessionId: 'sess-a', startedAt: at(2) },
    ])

    const response = await app.request(`/workspaces/${workspaceId}/runs/conversations/run-first`, asUser(users.owner.id))

    expect(await readJson<SessionGroup>(response)).toMatchObject({ groupId: 'sess-a', records: [{ runId: 'run-first' }, { runId: 'run-next' }] })
  })
})
