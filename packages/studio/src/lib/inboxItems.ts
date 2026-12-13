import type { CoverageCard, InboxItem, InboxKind, Proposal } from '@braidhq/schema'

/** The tab the queue is read through, one kind or the whole of it. */
export type InboxTab = InboxKind | 'all'

/**
 * One waiting thing, whichever kind it is.
 *
 * The list is shared because a reviewer asks one question of it, what needs me.
 * The detail is not, because answering and reviewing are different acts, and one shape for both would serve neither.
 * The server groups what waits on a person, and a run still in flight is added here from the coverage board.
 */
export type Item =
  | { readonly kind: 'running', readonly id: string, readonly card: CoverageCard }
  | InboxItem

/**
 * The waiting things in the order they are read.
 *
 * In flight first, because it is most likely to need somebody next, then the queue as the server pages it.
 * A proposal named from elsewhere that no loaded page holds yet leads, so following a link always lands on it.
 */
export function buildItems(input: {
  queue: readonly InboxItem[]
  running: readonly CoverageCard[]
  focused?: Proposal | undefined
}): Item[] {
  const pinned: Item[] = input.focused && !input.queue.some(item => item.id === input.focused!.id)
    ? [{ kind: 'proposal', id: input.focused.id, at: input.focused.generatedAt, record: input.focused }]
    : []
  return [
    ...input.running.map<Item>(card => ({ kind: 'running', id: card.lastRun!.runId, card })),
    ...pinned,
    ...input.queue,
  ]
}

/**
 * The linked proposal to pin for the tab the reader is on, if any.
 *
 * The Questions tab lists clarifications only, so a proposal pinned there would lead a list it does not belong to,
 * and the rows would outnumber the count on the tab.
 */
export function pinFor(tab: InboxTab, proposal: Proposal | undefined): Proposal | undefined {
  return tab === 'clarifications' ? undefined : proposal
}

/** Where a linked proposal stands, as its own fetch reports it, with a settled or missing one both gone. */
export type LinkedState = 'loading' | 'pending' | 'gone'

/**
 * Reads a linked proposal's fetch as a `LinkedState`.
 *
 * An error counts as gone only once nothing is fetching, since a link followed again hands back the last failure
 * while the retry that may well succeed is still on its way.
 */
export function linkedState(fetch: { data: Proposal | undefined, isError: boolean, isFetching: boolean }): LinkedState {
  if (fetch.data)
    return fetch.data.status === 'pending' ? 'pending' : 'gone'
  return fetch.isError && !fetch.isFetching ? 'gone' : 'loading'
}

/** What the queue does next with a linked proposal. */
export type FocusStep = 'wait' | 'show-all' | 'land' | 'let-go'

/**
 * The next step toward landing on a linked proposal.
 *
 * It lands once a row for it is in the list, which the pin brings about on any tab but Questions.
 * On Questions it moves to the whole queue, but only for a proposal that still waits,
 * since one already decided or missing would never appear there and the reader would be pulled off Questions for nothing.
 * Such a link is let go, so the reader is free to pick any tab afterwards.
 */
export function focusStep(tab: InboxTab, linked: LinkedState, listed: boolean): FocusStep {
  if (listed && tab !== 'clarifications')
    return 'land'
  if (linked === 'gone')
    return 'let-go'
  if (linked === 'pending' && tab === 'clarifications')
    return 'show-all'
  return 'wait'
}
