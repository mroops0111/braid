import type { SourceUnit } from '@braidhq/schema'
import type { Proposal } from './Proposal.js'

/**
 * The pending proposals a newly filed one replaces.
 *
 * A skill that restates a document files a proposal saying everything about it again whenever it changes.
 * The older proposal still waiting then repeats it, and reviewing both would apply the same changes twice.
 * Whether the skill restates is its own declaration, so the caller asks only for a skill that makes it.
 *
 * Kept narrow, so nothing a person might still want is dropped:
 * - both were filed by runs of the same skill, never by a person
 * - both belong to the same owner, since an owner cannot see another's proposal, and theirs would vanish unexplained
 * - both were drawn from exactly one unit, the same one, since a proposal from several units carries work the newer one may not repeat
 * - the older one resolves no clarification, since applying it is what closes an answered question
 */
export function proposalsSupersededBy(newer: Proposal, candidates: readonly Proposal[]): Proposal[] {
  const unit = soleUnit(newer)
  if (!newer.skillRunId || !unit)
    return []
  return candidates.filter((older) => {
    const olderUnit = soleUnit(older)
    return older.id !== newer.id
      && older.status === 'pending'
      && older.skillRunId !== undefined
      && older.generatedBy === newer.generatedBy
      && older.owner === newer.owner
      && older.clarificationId === undefined
      && olderUnit !== undefined
      && olderUnit.sourceId === unit.sourceId
      && olderUnit.path === unit.path
  })
}

function soleUnit(proposal: Proposal): SourceUnit | undefined {
  const units = proposal.sourceUnits ?? []
  return units.length === 1 ? units[0] : undefined
}
