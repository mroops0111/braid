import type { SessionGroup, SkillId, Timestamp, WorkspaceId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { InMemoryModelRepository } from '../../src/in-memory.js'
import { conversationsMatching, ModelService } from '../../src/index.js'

const workspaceId = 'ws-1' as WorkspaceId

function group(groupId: string, firstPrompt: string): SessionGroup {
  return { groupId, sessionId: groupId, records: [], firstPrompt, skillId: 'braid:ask' as SkillId, lastStartedAt: '2026-05-21T10:10:00Z' as Timestamp, title: null, startedBy: null }
}

describe('conversationsMatching', () => {
  it('finds a mention by the name the graph gives its node', async () => {
    const modelRepository = new InMemoryModelRepository()
    await modelRepository.applyOperations(workspaceId, [{ operation: 'addNode', payload: { id: 'ctx.publicForm', type: 'aggregate', name: 'Public Form', metadata: { missingRoles: ['code'] } } } as never])
    const conversations = [group('a', 'Explain @node:ctx.publicForm'), group('b', 'Unrelated')]

    const found = await conversationsMatching(new ModelService({ modelRepository }), workspaceId, conversations, 'public form')

    expect(found.map(conversation => conversation.groupId)).toEqual(['a'])
  })

  it('keeps every conversation for a blank text without reading the graph', async () => {
    const modelService: Pick<ModelService, 'getSnapshot'> = {
      getSnapshot: async () => {
        throw new Error('read the graph')
      },
    }

    expect(await conversationsMatching(modelService, workspaceId, [group('a', 'x')], ' ')).toHaveLength(1)
  })
})
