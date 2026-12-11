import type { ClarificationStatus, InboxItem, Proposal, SkillId, Timestamp, WorkspaceId } from '@braidhq/schema'
import { Proposal as ProposalEntity } from '@braidhq/core'
import { makeClarification, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { buildTestApp } from '../helpers/buildApp.js'
import { asUser, buildMultiUserApp } from '../helpers/multiUser.js'
import { readJson } from '../helpers/readJson.js'

const workspaceId = 'test-ws' as WorkspaceId

interface InboxBody {
  items: InboxItem[]
  total: number
  counts: { clarifications: number, proposals: number }
}

function filedAt(id: string, at: string): ProposalEntity {
  const data: Proposal = { ...makeProposal(workspaceId, { id }).toData(), generatedAt: at as Timestamp, generatedBy: 'extract' as SkillId }
  return new ProposalEntity(data)
}

describe('GET /workspaces/:ws/inbox', () => {
  it('pages the queue, parked runs first and changes newest first, with counts for each kind', async () => {
    const { app, deps } = await buildTestApp()
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-1', skillRunId: 'r-1', answerMode: 'resumes' }))
    await deps.clarificationRepository.save(makeClarification(workspaceId, { id: 'ct-2', skillRunId: 'r-1', answerMode: 'resumes' }))
    for (let index = 0; index < 22; index++)
      await deps.proposalRepository.save(filedAt(`p-${index}`, `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`))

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
    await deps.proposalRepository.save(filedAt('p-1', '2026-01-01T00:00:00.000Z'))

    const body = await readJson<InboxBody>(await app.request(`/workspaces/${workspaceId}/inbox?kind=clarifications`))

    expect(body).toMatchObject({ total: 1, items: [{ kind: 'question', id: 'ct-1' }], counts: { clarifications: 1, proposals: 1 } })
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
})
