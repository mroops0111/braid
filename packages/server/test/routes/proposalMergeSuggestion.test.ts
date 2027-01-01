import type { ProposalMerge, SkillId, SkillRunId } from '@braidhq/schema'
import { PluginRegistry } from '@braidhq/core'
import { inertSkillRunner, makeNode, makeProposal } from '@braidhq/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.js'
import { composeApp } from '../../src/composeApp.js'
import { makeOntology, makeWorkspace } from '../helpers/fakes.js'

const MERGE_SKILL = 'ddd:reconcile' as SkillId

/**
 * An app whose ontology binds the merge-suggestion role or not, holding one proposal that conflicts on a node's name.
 */
async function setup(options: { bound: boolean }) {
  const pluginRegistry = new PluginRegistry()
  pluginRegistry.register(makeOntology(options.bound ? { mergeSuggestion: { skillId: MERGE_SKILL, argsFor: id => `merge ${id}` } } : {}))
  const skillRunner = { ...inertSkillRunner(), start: vi.fn(async () => 'run-merge' as SkillRunId) }
  const deps = composeApp({ pluginRegistry, skillRunner })
  const workspace = makeWorkspace()
  await deps.workspaceRepository.save(workspace)
  await deps.modelRepository.applyOperations(workspace.id, [{ operation: 'addNode', payload: makeNode('ctx.chat', { name: 'Chat' }) }])
  const proposal = makeProposal(workspace.id, {
    id: 'p-1',
    operations: [{ operation: 'addNode', payload: { id: 'ctx.chat' as never, type: 'aggregate' as never, name: 'Conversation', status: 'draft' } }],
  })
  await deps.proposalRepository.save(proposal)
  return { app: createApp(deps), skillRunner, base: `/workspaces/${workspace.id}/proposals/p-1` }
}

describe('the ontology\'s merge-suggestion skill', () => {
  it('is offered and started pointed at the proposal when the ontology binds one', async () => {
    const { app, skillRunner, base } = await setup({ bound: true })

    const merge = await (await app.request(`${base}/merge`)).json() as ProposalMerge
    expect(merge.canSuggest).toBe(true)

    const started = await app.request(`${base}/merge-suggestion`, { method: 'POST' })
    expect(started.status).toBe(202)
    expect(await started.json()).toEqual({ runId: 'run-merge' })
    expect(skillRunner.start).toHaveBeenCalledWith(expect.anything(), MERGE_SKILL, 'merge p-1', expect.anything())
  })

  it('is neither offered nor started when the ontology binds none', async () => {
    const { app, skillRunner, base } = await setup({ bound: false })
    expect((await (await app.request(`${base}/merge`)).json() as ProposalMerge).canSuggest).toBe(false)
    expect((await app.request(`${base}/merge-suggestion`, { method: 'POST' })).status).toBe(400)
    expect(skillRunner.start).not.toHaveBeenCalled()
  })
})
