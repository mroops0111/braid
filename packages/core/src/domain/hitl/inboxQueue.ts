import type { Clarification, InboxItem, Proposal, SkillRunId } from '@braidhq/schema'

/**
 * The waiting things, grouped the way they are actually waited on.
 *
 * Runs parked on questions lead, since a run is stopped until they are answered,
 * then standing questions, then changes newest first.
 * Pure, so what belongs together is a rule rather than a rendering accident,
 * and the same rule holds whichever page of the queue a reader is on.
 */
export function queueInbox(input: {
  readonly pending: readonly Clarification[]
  readonly proposals: readonly Proposal[]
}): InboxItem[] {
  const parked = new Map<SkillRunId, Clarification[]>()
  const standing: Clarification[] = []
  for (const clarification of input.pending) {
    const runId = clarification.skillRunId
    if (runId && clarification.answerMode === 'resumes')
      parked.set(runId, [...(parked.get(runId) ?? []), clarification])
    else
      standing.push(clarification)
  }

  return [
    ...[...parked.entries()].map<InboxItem>(([runId, questions]) => ({ kind: 'parked', id: runId, questions })),
    ...standing.map<InboxItem>(record => ({ kind: 'question', id: record.id, record })),
    ...[...input.proposals]
      .sort((one, other) => other.generatedAt.localeCompare(one.generatedAt))
      .map<InboxItem>(record => ({ kind: 'proposal', id: record.id, at: record.generatedAt, record })),
  ]
}
