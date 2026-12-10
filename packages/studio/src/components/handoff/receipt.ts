/**
 * What a reviewer just decided, kept after the record leaves the queue.
 *
 * Settling an item moves the Inbox straight on to the next one, which is right for working a queue,
 * but it also took away the only sign the decision had gone through.
 */
export interface HandoffReceipt {
  outcome: 'applied' | 'rejected' | 'answered' | 'deferred' | 'skipped'
  /** The record's own title, so the receipt names what was decided. */
  title: string
  /** What the decision did or why it was made, such as the change applied or the reason given. */
  detail?: string
}
