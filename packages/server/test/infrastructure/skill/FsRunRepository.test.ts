import type { AbsolutePath, RunRecord, SkillId, SkillRunId, UserId, WorkspaceId } from '@braidhq/schema'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { at, T0 as isoTimestamp } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { runEventsPath, runsDir } from '../../../src/infrastructure/_shared/paths.js'
import { FsRunRepository } from '../../../src/infrastructure/skill/FsRunRepository.js'
import { makeWorkspace } from '../../helpers/fakes.js'

async function makeRoot(): Promise<AbsolutePath> {
  return (await mkdtemp(join(tmpdir(), 'braid-fs-run-'))) as AbsolutePath
}

function makeRecord(runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId: runId as SkillRunId,
    workspaceId: 'ws-1' as WorkspaceId,
    skillId: 'braid:ask' as SkillId,
    args: 'hi',
    resumed: false,
    startedBy: 'tester' as UserId,
    startedAt: isoTimestamp,
    outputForm: 'blocks',
    ...overrides,
  }
}

describe('FsRunRepository', () => {
  it('returns no records when the index file does not exist yet', async () => {
    const root = await makeRoot()
    const repo = new FsRunRepository()

    expect(await repo.listRecords(makeWorkspace({ rootPath: root }))).toEqual([])
  })

  it('lists records in reverse-chronological order by startedAt', async () => {
    const root = await makeRoot()
    const workspace = makeWorkspace({ rootPath: root })
    const repo = new FsRunRepository()

    await repo.saveRecord(workspace, makeRecord('sr-old', { startedAt: at(0) }))
    await repo.saveRecord(workspace, makeRecord('sr-new', { startedAt: at(60) }))

    const records = await repo.listRecords(workspace)
    expect(records.map(record => record.runId)).toEqual(['sr-new', 'sr-old'])
  })

  it('collapses repeat saves of the same runId to a single last-write-wins record', async () => {
    const root = await makeRoot()
    const workspace = makeWorkspace({ rootPath: root })
    const repo = new FsRunRepository()

    await repo.saveRecord(workspace, makeRecord('sr-1'))
    await repo.saveRecord(workspace, makeRecord('sr-1', {
      sessionId: 'sess-abc',
      completedAt: isoTimestamp,
      exitCode: 0,
    }))

    const records = await repo.listRecords(workspace)
    expect(records).toHaveLength(1)
    expect(records[0]?.sessionId).toBe('sess-abc')
    expect(records[0]?.exitCode).toBe(0)
  })

  it('replays every appended event for a single run in append order', async () => {
    const root = await makeRoot()
    const workspace = makeWorkspace({ rootPath: root })
    const repo = new FsRunRepository()

    await repo.appendEvent(workspace, 'sr-1' as SkillRunId, { type: 'message', text: 'hello' })
    await repo.appendEvent(workspace, 'sr-1' as SkillRunId, { type: 'message', text: 'world' })

    const collected: string[] = []
    for await (const event of repo.readEvents(workspace, 'sr-1' as SkillRunId)) {
      if (event.type === 'message')
        collected.push(event.text)
    }
    expect(collected).toEqual(['hello', 'world'])
  })

  it('reads a block recorded in the old shape instead of dropping the whole event', async () => {
    const root = await makeRoot()
    const workspace = makeWorkspace({ rootPath: root })
    const repo = new FsRunRepository()
    // Before the block protocol settled, audience was one string and a place the run opened was `agent-read`.
    const legacy = {
      type: 'block',
      id: 'b1',
      block: {
        audience: 'business',
        call: 'showTrace',
        searched: [],
        read: [{ provenance: 'agent-read', reference: { sourceId: 'spec', location: { uri: 'a.md' } } }],
        cited: [],
        skipped: [],
      },
    }
    await mkdir(runsDir(root), { recursive: true })
    await writeFile(runEventsPath(root, 'sr-legacy'), `${JSON.stringify(legacy)}\n`)

    const blocks: unknown[] = []
    for await (const event of repo.readEvents(workspace, 'sr-legacy' as SkillRunId)) {
      if (event.type === 'block')
        blocks.push(event.block)
    }
    expect(blocks).toMatchObject([{ call: 'showTrace', audiences: ['business'], read: [{ provenance: 'agent' }] }])
  })

  it('reads an old block meant for both audiences as one meant for everyone', async () => {
    const root = await makeRoot()
    const workspace = makeWorkspace({ rootPath: root })
    const repo = new FsRunRepository()
    // 'both' named every audience there was, which today is an empty list rather than a list of both.
    const legacy = { type: 'block', id: 'b1', block: { audience: 'both', call: 'showAnswer', markdown: 'the answer' } }
    await mkdir(runsDir(root), { recursive: true })
    await writeFile(runEventsPath(root, 'sr-both'), `${JSON.stringify(legacy)}\n`)

    const blocks: unknown[] = []
    for await (const event of repo.readEvents(workspace, 'sr-both' as SkillRunId)) {
      if (event.type === 'block')
        blocks.push(event.block)
    }
    expect(blocks).toEqual([{ call: 'showAnswer', markdown: 'the answer', audiences: [] }])
  })

  it('skips malformed lines without dropping the surrounding valid records', async () => {
    const root = await makeRoot()
    const workspace = makeWorkspace({ rootPath: root })
    const repo = new FsRunRepository()

    await repo.saveRecord(workspace, makeRecord('sr-1'))
    const { appendFile } = await import('node:fs/promises')
    const { runIndexPath } = await import('../../../src/infrastructure/_shared/paths.js')
    await appendFile(runIndexPath(root), 'not-json\n{"missing":"fields"}\n', 'utf-8')
    await repo.saveRecord(workspace, makeRecord('sr-2'))

    const records = await repo.listRecords(workspace)
    expect(records.map(record => record.runId).sort()).toEqual(['sr-1', 'sr-2'])
  })
})
