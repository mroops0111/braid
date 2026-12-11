import type { SkillRunId, WorkspaceId } from '@braidhq/schema'
import { UserId } from '@braidhq/schema'
import { makeWorkspace } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import { composeApp } from '../../src/composeApp.js'
import { RunOutputGate } from '../../src/infrastructure/skill/RunOutputGate.js'
import { RunTokenRegistry } from '../../src/infrastructure/skill/RunTokenRegistry.js'
import { asUser, buildMultiUserApp } from '../helpers/multiUser.js'

const workspaceId = 'w-1' as WorkspaceId
const base = `/workspaces/${workspaceId}/proposal-drafts`
const json = { 'Content-Type': 'application/json' }
const RUN = 'skill-run-1' as SkillRunId

// Every node needs evidence, so the fixtures declare a missing role rather than cite a source.
function node(id: string, metadata: object = { missingRoles: ['code'] }) {
  return { operation: 'addNode', payload: { id, type: 'aggregate', name: id, metadata } }
}

async function build() {
  const runTokens = new RunTokenRegistry()
  const outputGate = new RunOutputGate()
  const deps = composeApp({ accessTokenVerifiers: [runTokens], outputGate })
  await deps.workspaceRepository.save(makeWorkspace({ id: workspaceId }))
  const app = createApp(deps)
  const asRun = { ...json, Authorization: `Bearer ${runTokens.issue(RUN, UserId.parse('local-user'))}` }
  return { app, outputGate, asRun }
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

async function put(app: ReturnType<typeof createApp>, draftId: string, changes: unknown[], headers: Record<string, string> = json): Promise<Response> {
  return app.request(`${base}/${draftId}/changes`, { method: 'PUT', headers, body: JSON.stringify({ changes }) })
}

describe('proposal drafts', () => {
  it('files a proposal written in pieces, under the id its draft had', async () => {
    const { app } = await build()
    const draftId = await open(app)

    const written = await put(app, draftId, [node('n-order'), node('n-line')])
    expect(written.status).toBe(200)
    expect(await written.json()).toMatchObject({ id: draftId, keys: ['node:n-order', 'node:n-line'], changeCount: 2, issues: [] })

    const dropped = await app.request(`${base}/${draftId}/changes/drop`, { method: 'POST', headers: json, body: JSON.stringify({ keys: ['node:n-line'] }) })
    expect(await dropped.json()).toMatchObject({ keys: ['node:n-line'], changeCount: 1 })

    const renamed = await app.request(`${base}/${draftId}`, { method: 'PATCH', headers: json, body: JSON.stringify({ rationale: 'Adds the order aggregate.' }) })
    expect(await renamed.json()).toMatchObject({ rationale: 'Adds the order aggregate.', changes: [{ key: 'node:n-order' }] })

    const submitted = await app.request(`${base}/${draftId}/submit`, { method: 'POST', headers: json })
    expect(submitted.status).toBe(201)
    expect(await submitted.json()).toMatchObject({ id: draftId, status: 'pending', rationale: 'Adds the order aggregate.' })

    const listed = await app.request(`/workspaces/${workspaceId}/proposals?status=pending`)
    expect((await listed.json() as { items: { id: string }[] }).items.map(item => item.id)).toEqual([draftId])
  })

  it('refuses a write that leaves an edge with a missing end, naming what is missing', async () => {
    const { app } = await build()
    const draftId = await open(app)

    const response = await put(app, draftId, [{ operation: 'addEdge', payload: { id: 'e-1', type: 'contains', fromNodeId: 'n-a', toNodeId: 'n-b' } }])

    expect(response.status).toBe(400)
    const body = await response.json() as { issues: { code: string, message: string }[] }
    expect(body.issues).toEqual([expect.objectContaining({ code: 'structural.preview-failed', message: expect.stringContaining('n-a') })])
  })

  it('keeps a node that breaks a content rule, and holds the submit until it is fixed', async () => {
    const { app } = await build()
    const draftId = await open(app)

    const written = await put(app, draftId, [node('n-bare', {})])
    expect(written.status).toBe(200)
    expect(await written.json()).toMatchObject({ changeCount: 1, issues: [{ code: 'evidence.no-source-or-missing-roles', nodeId: 'n-bare' }] })
    expect((await app.request(`${base}/${draftId}/submit`, { method: 'POST', headers: json })).status).toBe(400)

    await put(app, draftId, [node('n-bare')])
    expect((await app.request(`${base}/${draftId}/submit`, { method: 'POST', headers: json })).status).toBe(201)
  })

  it('throws a draft away, after which it is gone', async () => {
    const { app } = await build()
    const draftId = await open(app)

    expect((await app.request(`${base}/${draftId}`, { method: 'DELETE', headers: json })).status).toBe(204)
    expect((await app.request(`${base}/${draftId}`, { headers: json })).status).toBe(404)
  })

  it('reports a run\'s draft as absent to anyone else', async () => {
    const { app, asRun } = await build()
    const draftId = await open(app, asRun)

    expect((await app.request(`${base}/${draftId}`, { headers: json })).status).toBe(404)
  })

  it('holds a watched run to saying whether it has a question, before it may draft', async () => {
    const { app, asRun, outputGate } = await build()
    outputGate.open(RUN, { unattended: false })

    const refused = await app.request(base, { method: 'POST', headers: asRun, body: JSON.stringify({ rationale: 'Too early.' }) })

    expect(refused.status).toBe(400)
    expect(await refused.text()).toMatch(/report_no_clarification/)
  })

  // The gate opens per run, so a draft opened before the gate applied still meets it on the way out.
  it('holds a watched run to the same before it may submit', async () => {
    const { app, asRun, outputGate } = await build()
    const draftId = await open(app, asRun)
    await put(app, draftId, [node('n-order')], asRun)
    outputGate.open(RUN, { unattended: false })

    const refused = await app.request(`${base}/${draftId}/submit`, { method: 'POST', headers: asRun })

    expect(refused.status).toBe(400)
    expect(await refused.text()).toMatch(/report_no_clarification/)
  })

  it('lets only someone who may settle a proposal file one without a run', async () => {
    const { app, workspaceId: memberWorkspace, users } = await buildMultiUserApp()
    const as = (id: string) => ({ ...json, ...asUser(id as never).headers })
    const memberBase = `/workspaces/${memberWorkspace}/proposal-drafts`
    const body = JSON.stringify({ rationale: 'By hand.', generatedBy: 'ddd:extract' })

    expect((await app.request(memberBase, { method: 'POST', headers: as(users.guest.id), body })).status).toBe(403)
    expect((await app.request(memberBase, { method: 'POST', headers: as(users.maintainer.id), body })).status).toBe(201)
  })

  // Extending a registered schema would emit an allOf that states the id twice, once optional, once required.
  it('states each addition\'s id once, as required, in the spec a run is given', async () => {
    const { app } = await buildMultiUserApp()
    const spec = await (await app.request('/openapi/runs/build/blocks/openapi.json')).json() as { components: { schemas: Record<string, Record<string, unknown>> } }
    for (const name of ['AddNodeChange', 'AddEdgeChange']) {
      const change = spec.components.schemas[name]!
      expect(change.allOf).toBeUndefined()
      const payload = (change.properties as Record<string, { required?: string[] }>).payload!
      expect(payload.required).toContain('id')
    }
  })
})
