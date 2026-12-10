import type { SkillRunId, WorkspaceId } from '@braidhq/schema'
import { UserId } from '@braidhq/schema'
import { makeWorkspace } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import { composeApp } from '../../src/composeApp.js'
import { RunOutputGate } from '../../src/infrastructure/skill/RunOutputGate.js'
import { RunTokenRegistry } from '../../src/infrastructure/skill/RunTokenRegistry.js'

const workspaceId = 'w-1' as WorkspaceId
const base = `/workspaces/${workspaceId}/proposal-drafts`
const json = { 'Content-Type': 'application/json' }
const RUN = 'skill-run-1' as SkillRunId

// Every node needs evidence, so the fixtures declare a missing role rather than cite a source.
function node(id: string) {
  return { operation: 'addNode', payload: { id, type: 'aggregate', name: id, metadata: { missingRoles: ['code'] } } }
}

async function build() {
  const runTokens = new RunTokenRegistry()
  const outputGate = new RunOutputGate()
  const deps = composeApp({ accessTokenVerifiers: [runTokens], outputGate })
  await deps.workspaceRepository.save(makeWorkspace({ id: workspaceId }))
  const app = createApp(deps)
  const asRun = { ...json, Authorization: `Bearer ${runTokens.issue(RUN, UserId.parse('local-user'))}` }
  return { app, deps, outputGate, asRun }
}

async function open(app: ReturnType<typeof createApp>, headers: Record<string, string> = json): Promise<string> {
  const response = await app.request(base, {
    method: 'POST',
    headers,
    body: JSON.stringify({ rationale: 'Adds ordering.', generatedBy: 'ddd:extract' }),
  })
  expect(response.status).toBe(201)
  return (await response.json() as { id: string }).id
}

describe('proposal drafts', () => {
  it('files a proposal written in pieces, under the id its draft had', async () => {
    const { app } = await build()
    const draftId = await open(app)

    const put = await app.request(`${base}/${draftId}/changes`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ changes: [node('n-order'), node('n-line')] }),
    })
    expect(put.status).toBe(200)
    expect(await put.json()).toMatchObject({ id: draftId, keys: ['node:n-order', 'node:n-line'], changeCount: 2, issues: [] })

    const dropped = await app.request(`${base}/${draftId}/changes/drop`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ keys: ['node:n-line'] }),
    })
    expect(await dropped.json()).toMatchObject({ changeCount: 1 })

    const renamed = await app.request(`${base}/${draftId}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ rationale: 'Adds the order aggregate.' }),
    })
    expect(await renamed.json()).toMatchObject({ rationale: 'Adds the order aggregate.', changes: [{ key: 'node:n-order' }] })

    const submitted = await app.request(`${base}/${draftId}/submit`, { method: 'POST', headers: json })
    expect(submitted.status).toBe(201)
    expect(await submitted.json()).toMatchObject({ id: draftId, status: 'pending', rationale: 'Adds the order aggregate.' })

    const listed = await app.request(`/workspaces/${workspaceId}/proposals?status=pending`)
    expect((await listed.json() as { items: { id: string }[] }).items.map(item => item.id)).toEqual([draftId])
  })

  it('refuses a write that leaves an edge with a missing end, and says why', async () => {
    const { app } = await build()
    const draftId = await open(app)

    const response = await app.request(`${base}/${draftId}/changes`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ changes: [{ operation: 'addEdge', payload: { id: 'e-1', type: 'contains', fromNodeId: 'n-a', toNodeId: 'n-b' } }] }),
    })

    expect(response.status).toBe(400)
    expect(await response.text()).toMatch(/n-a|not found/)
  })

  it('reports a run\'s draft as absent to anyone else', async () => {
    const { app, asRun } = await build()
    const draftId = await open(app, asRun)

    const response = await app.request(`${base}/${draftId}`, { headers: json })

    expect(response.status).toBe(404)
  })

  it('holds a watched run to saying whether it has a question, before it may draft or submit', async () => {
    const { app, asRun, outputGate } = await build()
    outputGate.open(RUN, { unattended: false })

    const refused = await app.request(base, {
      method: 'POST',
      headers: asRun,
      body: JSON.stringify({ rationale: 'Too early.' }),
    })

    expect(refused.status).toBe(400)
    expect(await refused.text()).toMatch(/report_no_clarification/)
  })

  it('no longer takes a whole proposal in one call', async () => {
    const { app } = await build()

    const response = await app.request(`/workspaces/${workspaceId}/proposals`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ operations: [node('n-order')], generatedBy: 'ddd:extract', rationale: 'all at once' }),
    })

    expect(response.status).toBe(404)
  })
})
