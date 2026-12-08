import type { EmittedBlock } from '@braidhq/schema'

/** How far an answer can be trusted, counted from its own blocks. */
export interface TrustSummary {
  /** Whether the answer carries a reading trail at all, since none says nothing about how much was read. */
  readonly traced: boolean
  /** Distinct sources the run opened, across every trace in the answer. */
  readonly sources: number
  /** Distinct sources the run opened and then left out. */
  readonly skipped: number
  /** Findings of any verdict, so a summary can tell "none in conflict" from "nothing checked". */
  readonly checked: number
  readonly conflicts: number
  /** The block a reader is taken to when they ask where the conflicts are. */
  readonly firstConflictId: string | null
}

/**
 * The counts a reader weighs an answer by, read once rather than per surface.
 *
 * A source is counted once however many turns opened it,
 * since a follow-up rereading the same file learned nothing new from it.
 */
export function trustSummary(blocks: readonly EmittedBlock[]): TrustSummary {
  const read = new Set<string>()
  const skipped = new Set<string>()
  let traced = false
  let checked = 0
  let conflicts = 0
  let firstConflictId: string | null = null
  for (const entry of blocks) {
    const block = entry.block
    if (block.call === 'showTrace') {
      traced = true
      for (const ref of block.read)
        read.add(JSON.stringify(ref.reference))
      for (const skip of block.skipped)
        skipped.add(JSON.stringify(skip.ref.reference))
    }
    else if (block.call === 'showFinding') {
      checked++
      if (block.verdict === 'conflict') {
        conflicts++
        firstConflictId ??= entry.id
      }
    }
  }
  return { traced, sources: read.size, skipped: skipped.size, checked, conflicts, firstConflictId }
}
