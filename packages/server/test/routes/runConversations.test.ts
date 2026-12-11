import type { SessionGroup } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { asUser, buildMultiUserApp } from '../helpers/multiUser.js'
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
})
