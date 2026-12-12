import type { HandoffFilter, SkillRunId, Timestamp } from '@braidhq/schema'
import type { HandoffVisibility } from './handoffVisibility.js'
import { handoffVisibleTo } from './handoffVisibility.js'

/** The part of a handoff a list narrows and orders by. */
export interface ListedHandoff extends HandoffVisibility {
  readonly skillRunId?: SkillRunId | undefined
  readonly generatedAt?: Timestamp | undefined
}

/**
 * The handoffs a filter keeps, put in the order a list shows them, newest first.
 *
 * Shared by every store, so a list reads in the same order whichever one holds it.
 * One with no `generatedAt` sorts last, since nothing says when it was made.
 */
export function narrowAndOrderHandoffs<T extends ListedHandoff>(handoffs: readonly T[], filter?: HandoffFilter): T[] {
  const viewerId = filter?.viewerId
  const skillRunId = filter?.skillRunId
  return handoffs
    .filter(handoff => skillRunId === undefined || handoff.skillRunId === skillRunId)
    // Absent viewerId means no narrowing, which is what `workspace.manage` grants.
    .filter(handoff => viewerId === undefined || handoffVisibleTo(handoff, viewerId))
    .sort((one, other) => (other.generatedAt ?? '').localeCompare(one.generatedAt ?? ''))
}
