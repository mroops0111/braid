import type { ReactorCycle, ReactorCycleId, SourceId, Timestamp, WorkspaceId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { buildTestApp } from '../helpers/buildApp.js'
import { readJson } from '../helpers/readJson.js'

const workspaceId = 'test-ws' as WorkspaceId

function cycle(index: number): ReactorCycle {
  return {
    id: `cycle-${index}` as ReactorCycleId,
    workspaceId,
    sourceId: 'spec' as SourceId,
    startedAt: `2026-05-21T10:${String(index).padStart(2, '0')}:00.000Z` as Timestamp,
    status: 'completed',
    units: [],
  }
}

describe('GET /workspaces/:ws/reactor-cycles', () => {
  it('pages the passes newest first, and says how many there are', async () => {
    const { app, deps } = await buildTestApp()
    for (let index = 0; index < 22; index++)
      await deps.reactorCycleRepository.save(cycle(index))

    const first = await readJson<{ items: ReactorCycle[], total: number }>(await app.request(`/workspaces/${workspaceId}/reactor-cycles`))
    const rest = await readJson<{ items: ReactorCycle[], total: number }>(await app.request(`/workspaces/${workspaceId}/reactor-cycles?offset=20`))

    expect(first.total).toBe(22)
    expect(first.items).toHaveLength(20)
    expect(first.items[0]?.id).toBe('cycle-21')
    expect(rest.items.map(pass => pass.id)).toEqual(['cycle-1', 'cycle-0'])
  })
})
