import type { ProposalMerge, RunRecord, SkillId, SkillRunId } from '@braidhq/schema'
import { PluginRegistry } from '@braidhq/core'
import { UserId } from '@braidhq/schema'
import { inertRunRepository, inertSkillRunner, makeNode, makeProposal, makeRunRecord } from '@braidhq/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.js'
import { composeApp } from '../../src/composeApp.js'
import { RunTokenRegistry } from '../../src/infrastructure/skill/RunTokenRegistry.js'
import { makeOntology, makeWorkspace } from '../helpers/fakes.js'

const MERGE_SKILL = 'ddd:reconcile' as SkillId
const MERGE_RUN = 'run-merge' as SkillRunId
const OTHER_RUN = 'run-extract' as SkillRunId
const json = { 'Content-Type': 'application/json' }

/**
 * An app whose ontology binds the merge-suggestion role or not, holding one proposal that conflicts on a node's name.
 * Starting the skill records a run that stays active, and a run of another skill is already on record.
 */
async function setup(options: { bound: boolean }) {
  const pluginRegistry = new PluginRegistry()
  pluginRegistry.register(makeOntology(options.bound ? { mergeSuggestion: { skillId: MERGE_SKILL, argsFor: id => `merge ${id}` } } : {}))
  const workspace = makeWorkspace()
  const records: RunRecord[] = [makeRunRecord({ runId: OTHER_RUN, workspaceId: workspace.id, skillId: 'ddd:extract' as SkillId, args: 'merge p-1' })]
  const skillRunner = {
    ...inertSkillRunner(),
    isActive: (runId: SkillRunId) => runId === MERGE_RUN,
    start: vi.fn(async (_workspace, skillId: SkillId, args: string) => {
      records.push(makeRunRecord({ runId: MERGE_RUN, workspaceId: workspace.id, skillId, args }))
      return MERGE_RUN
    }),
  }
  const runTokens = new RunTokenRegistry()
  const deps = composeApp({ pluginRegistry, skillRunner, runRepository: { ...inertRunRepository(), listRecords: async () => records }, accessTokenVerifiers: [runTokens] })
  await deps.workspaceRepository.save(workspace)
  await deps.modelRepository.applyOperations(workspace.id, [{ operation: 'addNode', payload: makeNode('ctx.chat', { name: 'Chat' }) }])
  await deps.proposalRepository.save(makeProposal(workspace.id, {
    id: 'p-1',
    operations: [{ operation: 'addNode', payload: { id: 'ctx.chat' as never, type: 'aggregate' as never, name: 'Conversation', status: 'draft' } }],
  }))
  await deps.proposalRepository.save(makeProposal(workspace.id, { id: 'p-clean' }))
  const asRun = (runId: SkillRunId) => ({ ...json, Authorization: `Bearer ${runTokens.issue(runId, UserId.parse('local-user'))}` })
  return { app: createApp(deps), skillRunner, asRun, base: `/workspaces/${workspace.id}/proposals/p-1` }
}

const suggestion = { suggestions: [{ key: 'node:ctx.chat', field: 'name', value: 'Chat Conversation' }] }

describe('the ontology\'s merge-suggestion skill', () => {
  it('is named, started pointed at the proposal, and started only once while it runs', async () => {
    const { app, skillRunner, base } = await setup({ bound: true })
    expect(await (await app.request(`${base}/merge`)).json()).toMatchObject({ suggestionSkillId: MERGE_SKILL, suggesting: false })

    const started = await app.request(`${base}/merge-suggestion`, { method: 'POST' })
    expect(started.status).toBe(202)
    expect(skillRunner.start).toHaveBeenCalledWith(expect.anything(), MERGE_SKILL, 'merge p-1', expect.anything())
    expect((await (await app.request(`${base}/merge`)).json() as ProposalMerge).suggesting).toBe(true)
    expect((await app.request(`${base}/merge-suggestion`, { method: 'POST' })).status).toBe(409)
  })

  it('takes suggestions from the run started for this proposal, and refuses any other run', async () => {
    const { app, asRun, base } = await setup({ bound: true })
    await app.request(`${base}/merge-suggestion`, { method: 'POST' })

    const other = await app.request(`${base}/merge-suggestions`, { method: 'PUT', headers: asRun(OTHER_RUN), body: JSON.stringify(suggestion) })
    expect(other.status).toBe(403)
    const own = await app.request(`${base}/merge-suggestions`, { method: 'PUT', headers: asRun(MERGE_RUN), body: JSON.stringify(suggestion) })
    expect(own.status).toBe(200)
    expect((await (await app.request(`${base}/merge`)).json() as ProposalMerge).suggestions).toEqual([expect.objectContaining({ value: 'Chat Conversation', skillRunId: MERGE_RUN })])
  })

  it('refuses to start for a proposal with no conflicting name or description', async () => {
    const { app, skillRunner, base } = await setup({ bound: true })
    expect((await app.request(`${base.replace('p-1', 'p-clean')}/merge-suggestion`, { method: 'POST' })).status).toBe(400)
    expect(skillRunner.start).not.toHaveBeenCalled()
  })

  it('is neither named nor started when the ontology binds none', async () => {
    const { app, skillRunner, base } = await setup({ bound: false })
    expect((await (await app.request(`${base}/merge`)).json() as ProposalMerge).suggestionSkillId).toBeUndefined()
    expect((await app.request(`${base}/merge-suggestion`, { method: 'POST' })).status).toBe(400)
    expect(skillRunner.start).not.toHaveBeenCalled()
  })
})
