import { workspaceEventsUrl } from './api'

export type WorkspaceEventListener = (event: MessageEvent) => void

/** Listeners keyed by the SSE event name they follow, such as `proposal.applied`. */
export type WorkspaceEventHandlers = Readonly<Record<string, WorkspaceEventListener>>

interface Channel {
  /** Replaced when the browser has closed it for good, as it does after a response other than 200. */
  source: EventSource
  readonly listeners: Map<string, Set<WorkspaceEventListener>>
}

/**
 * One open stream per events URL, shared by every subscriber in the tab.
 *
 * A browser allows six HTTP/1.1 connections to one host, and an EventSource holds one for as long as it is open.
 * When each consumer opened its own, a few Studio tabs used up the pool,
 * and the next tab waited forever on its first request.
 * The key is the full URL rather than the workspace id, because the URL carries the bearer token,
 * so a new token opens a new stream instead of reusing one the server may have stopped trusting.
 */
const channels = new Map<string, Channel>()

/**
 * Follow a workspace's event stream with the given handlers, and return the function that stops following it.
 *
 * The first subscriber opens the stream and the last one to leave closes it.
 */
export function subscribeWorkspaceEvents(workspaceId: string, handlers: WorkspaceEventHandlers): () => void {
  const url = workspaceEventsUrl(workspaceId)
  const channel = channels.get(url) ?? openChannel(url)
  // A stream the browser gave up on never reconnects, so a later subscriber reopens it rather than joining a dead one.
  if (channel.source.readyState === EventSource.CLOSED) {
    channel.source = new EventSource(url)
    for (const type of channel.listeners.keys())
      dispatch(channel, type)
  }
  const added: Array<[string, WorkspaceEventListener]> = []

  for (const [type, listener] of Object.entries(handlers)) {
    let set = channel.listeners.get(type)
    if (!set) {
      set = new Set()
      channel.listeners.set(type, set)
      dispatch(channel, type)
    }
    set.add(listener)
    added.push([type, listener])
  }

  return () => {
    for (const [type, listener] of added)
      channel.listeners.get(type)?.delete(listener)
    const remaining = [...channel.listeners.values()].some(set => set.size > 0)
    if (!remaining && channels.get(url) === channel) {
      channel.source.close()
      channels.delete(url)
    }
  }
}

/** Hands each event of one type to every listener on the channel, one failing listener not stopping the rest. */
function dispatch(channel: Channel, type: string): void {
  channel.source.addEventListener(type, (event) => {
    // Copy first, so a handler that unsubscribes does not change the set mid-loop.
    for (const each of [...(channel.listeners.get(type) ?? [])]) {
      try {
        each(event as MessageEvent)
      }
      catch (error) {
        console.error(`A ${type} listener failed`, error)
      }
    }
  })
}

function openChannel(url: string): Channel {
  const channel: Channel = { source: new EventSource(url), listeners: new Map() }
  channels.set(url, channel)
  return channel
}
