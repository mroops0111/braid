import type { CoverageCard, InboxItem, Proposal } from '@braidhq/schema'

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
