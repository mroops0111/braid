import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The URL carries the token, so the stub lets a case change it and see the channel split.
const urlState = vi.hoisted(() => ({ token: 't1' }))

vi.mock('../../src/lib/api', () => ({
  workspaceEventsUrl: (workspaceId: string) => `/workspaces/${workspaceId}/events?token=${urlState.token}`,
}))

class FakeEventSource {
  static opened: FakeEventSource[] = []
  readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>()
  closed = false

  constructor(readonly url: string) {
    FakeEventSource.opened.push(this)
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  close(): void {
    this.closed = true
  }

  emit(type: string, data: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? [])
      listener({ data: JSON.stringify(data) } as MessageEvent)
  }
}

vi.stubGlobal('EventSource', FakeEventSource)

const { subscribeWorkspaceEvents } = await import('../../src/lib/workspaceEventChannel')

beforeEach(() => {
  FakeEventSource.opened = []
  urlState.token = 't1'
})

afterEach(() => {
  // Every case unsubscribes what it opened, so no channel leaks into the next.
  expect(FakeEventSource.opened.every(source => source.closed)).toBe(true)
})

describe('subscribeWorkspaceEvents', () => {
  it('opens one stream for every subscriber to a workspace', () => {
    const a = vi.fn()
    const b = vi.fn()
    const offA = subscribeWorkspaceEvents('ws', { 'proposal.applied': a })
    const offB = subscribeWorkspaceEvents('ws', { 'proposal.applied': b, 'run.started': b })

    expect(FakeEventSource.opened).toHaveLength(1)
    FakeEventSource.opened[0]!.emit('proposal.applied', { id: 'p1' })
    expect(a).toHaveBeenCalledOnce()
    expect(b).toHaveBeenCalledOnce()
    expect(JSON.parse(a.mock.calls[0]![0].data)).toEqual({ id: 'p1' })

    offA()
    offB()
  })

  it('keeps the stream open until the last subscriber leaves', () => {
    const offA = subscribeWorkspaceEvents('ws', { 'run.started': vi.fn() })
    const late = vi.fn()
    const offB = subscribeWorkspaceEvents('ws', { 'run.started': late })
    const source = FakeEventSource.opened[0]!

    offA()
    expect(source.closed).toBe(false)
    source.emit('run.started')
    expect(late).toHaveBeenCalledOnce()

    offB()
    expect(source.closed).toBe(true)
  })

  it('stops delivering to a subscriber once it leaves', () => {
    const gone = vi.fn()
    const stays = vi.fn()
    const offGone = subscribeWorkspaceEvents('ws', { 'run.started': gone })
    const offStays = subscribeWorkspaceEvents('ws', { 'run.started': stays })

    offGone()
    FakeEventSource.opened[0]!.emit('run.started')
    expect(gone).not.toHaveBeenCalled()
    expect(stays).toHaveBeenCalledOnce()

    offStays()
  })

  it('opens a fresh stream after the old one closed', () => {
    subscribeWorkspaceEvents('ws', { 'run.started': vi.fn() })()
    const off = subscribeWorkspaceEvents('ws', { 'run.started': vi.fn() })

    expect(FakeEventSource.opened).toHaveLength(2)
    expect(FakeEventSource.opened[0]!.closed).toBe(true)
    expect(FakeEventSource.opened[1]!.closed).toBe(false)

    off()
  })

  it('keeps workspaces and tokens on separate streams', () => {
    const offA = subscribeWorkspaceEvents('ws-a', { 'run.started': vi.fn() })
    const offB = subscribeWorkspaceEvents('ws-b', { 'run.started': vi.fn() })
    urlState.token = 't2'
    const offA2 = subscribeWorkspaceEvents('ws-a', { 'run.started': vi.fn() })

    expect(FakeEventSource.opened.map(source => source.url)).toEqual([
      '/workspaces/ws-a/events?token=t1',
      '/workspaces/ws-b/events?token=t1',
      '/workspaces/ws-a/events?token=t2',
    ])

    offA()
    offB()
    offA2()
  })

  it('lets a handler unsubscribe while the event is being delivered', () => {
    const second = vi.fn()
    let offFirst = (): void => {}
    const first = vi.fn(() => offFirst())
    offFirst = subscribeWorkspaceEvents('ws', { 'run.started': first })
    const offSecond = subscribeWorkspaceEvents('ws', { 'run.started': second })

    FakeEventSource.opened[0]!.emit('run.started')
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()

    offSecond()
  })
})
