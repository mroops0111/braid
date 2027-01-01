import type { ProposalMerge, User, WorkspaceId } from '@braidhq/schema'
import type { OpenAPIHono } from '@hono/zod-openapi'
import { describe, expect, it } from 'vitest'
import { fileProposal } from '../helpers/fileProposal.js'
import { asUser, buildMultiUserApp } from '../helpers/multiUser.js'

function send(user: User, method: 'POST' | 'PUT', body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json', 'X-Braid-User': user.id }, body: JSON.stringify(body) }
}

const evidence = { sourceReferences: [], missingRoles: ['code'] }

// The conflict is on a name, since a description would be run through the writing style on every write, which is slow and beside the point.
function addsContext(name: string, extra: readonly unknown[] = []): unknown[] {
  return [
    { operation: 'addNode', payload: { id: 'ctx.chat', type: 'command', name, metadata: evidence } },
    ...extra,
  ]
}

async function file(app: OpenAPIHono, workspaceId: WorkspaceId, user: User, operations: unknown[]): Promise<string> {
  const response = await fileProposal(app, workspaceId, { operations, generatedBy: 'extract', rationale: 'test' }, asUser(user.id).headers)
  expect(response.status).toBe(201)
  return (await response.json() as { id: string }).id
}

/** Two proposals filed while the graph was empty, both adding the same node, the first applied. */
async function secondOfTwo(secondName: string) {
  const handle = await buildMultiUserApp()
  const { app, workspaceId, users } = handle
  const first = await file(app, workspaceId, users.owner, addsContext('Chat'))
  const second = await file(app, workspaceId, users.owner, addsContext(secondName, [
    { operation: 'addNode', payload: { id: 'cmd.ask', type: 'command', name: 'Ask', metadata: evidence } },
  ]))
  const applied = await app.request(`/workspaces/${workspaceId}/proposals/${first}/apply`, send(users.owner, 'POST', {}))
  expect(applied.status).toBe(200)
  return { ...handle, second, base: `/workspaces/${workspaceId}/proposals/${second}` }
}

describe('a proposal the graph moved under', () => {
  it('merges onto the graph and applies, where applying it as written would fail', async () => {
    const { app, users, base } = await secondOfTwo('Chat')

    const merge = await (await app.request(`${base}/merge`, asUser(users.owner.id))).json() as ProposalMerge
    expect(merge.baseCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(merge.headCommit).not.toBe(merge.baseCommit)
    expect(merge.outcomes).toEqual([{ key: 'node:ctx.chat', outcome: 'converged' }, { key: 'node:cmd.ask', outcome: 'clean' }])
    expect(merge.conflicts).toEqual([])
    expect(merge.canSuggest).toBe(false)

    const validation = await (await app.request(`${base}/validate`, asUser(users.owner.id))).json() as { ok: boolean }
    expect(validation.ok).toBe(true)
    expect((await app.request(`${base}/apply`, send(users.owner, 'POST', {}))).status).toBe(200)
  })

  it('refuses to apply over an unsettled conflict, and applies the side a person picks', async () => {
    const { app, users, base } = await secondOfTwo('Conversation')

    const merge = await (await app.request(`${base}/merge`, asUser(users.owner.id))).json() as ProposalMerge
    expect(merge.conflicts).toEqual([{ key: 'node:ctx.chat', field: 'name', current: 'Chat', proposed: 'Conversation' }])

    expect((await app.request(`${base}/apply`, send(users.owner, 'POST', {}))).status).toBe(409)
    const resolutions = [{ key: 'node:ctx.chat', field: 'name', take: 'proposed' }]
    expect((await app.request(`${base}/apply`, send(users.owner, 'POST', { resolutions }))).status).toBe(200)
  })

  it('keeps a suggestion a person writes for a conflicting field, and refuses one for a field that does not conflict', async () => {
    const { app, users, base } = await secondOfTwo('Conversation')
    const put = (suggestions: unknown[]) => app.request(`${base}/merge-suggestions`, send(users.owner, 'PUT', { suggestions }))

    expect((await put([{ key: 'node:ctx.chat', field: 'name', value: 'Chat Conversation' }])).status).toBe(200)
    const merge = await (await app.request(`${base}/merge`, asUser(users.owner.id))).json() as ProposalMerge
    expect(merge.suggestions).toEqual([expect.objectContaining({ key: 'node:ctx.chat', field: 'name', value: 'Chat Conversation' })])
    expect((await put([{ key: 'node:cmd.ask', field: 'name', value: 'Question' }])).status).toBe(400)
  })

  it('refuses to start a suggestion when the ontology names no skill for it', async () => {
    const { app, users, base } = await secondOfTwo('Conversation')
    expect((await app.request(`${base}/merge-suggestion`, send(users.owner, 'POST', {}))).status).toBe(400)
  })

  it('lets a guest neither read the merge nor write to it', async () => {
    const { app, users, base } = await secondOfTwo('Conversation')
    expect((await app.request(`${base}/merge`, asUser(users.guest.id))).status).toBe(403)
    expect((await app.request(`${base}/merge-suggestion`, send(users.guest, 'POST', {}))).status).toBe(403)
    const suggestions = [{ key: 'node:ctx.chat', field: 'name', value: 'x' }]
    expect((await app.request(`${base}/merge-suggestions`, send(users.guest, 'PUT', { suggestions }))).status).toBe(403)
  })
})
