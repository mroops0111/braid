import { z } from 'zod'
import { Clarification } from './clarification.js'
import { ClarificationId, ProposalId, SkillRunId, Timestamp } from './common.js'
import { pageOf } from './page.js'
import { Proposal } from './proposal.js'

/**
 * One thing waiting on a person, whichever kind it is.
 *
 * A parked run is one item however many questions it holds, because one run is one interrupt,
 * and answering the last of them carries that one run on.
 * A standing question stands alone, because nothing groups it and nothing waits.
 */
export const InboxItem = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('parked'),
    id: SkillRunId.describe('The run that is waiting.'),
    questions: z.array(Clarification).describe('Every question the run waits on, all answered before it carries on.'),
  }).openapi('InboxParkedRun'),
  z.object({
    kind: z.literal('question'),
    id: ClarificationId.describe('The clarification\'s id.'),
    record: Clarification,
  }).openapi('InboxQuestion'),
  z.object({
    kind: z.literal('proposal'),
    id: ProposalId.describe('The proposal\'s id.'),
    at: Timestamp.describe('When the proposal was filed.'),
    record: Proposal,
  }).openapi('InboxProposal'),
]).describe('One thing waiting on a person. `kind` says which.').openapi('InboxItem')
export type InboxItem = z.infer<typeof InboxItem>

export const InboxKind = z.enum(['clarifications', 'proposals']).describe('Keep only questions, parked runs included, or only proposals.')
export type InboxKind = z.infer<typeof InboxKind>

/** How many items of each kind wait, whatever the page holds. */
export const InboxCounts = z.object({
  clarifications: z.number().int().nonnegative().describe('Parked runs and standing questions.'),
  proposals: z.number().int().nonnegative().describe('Proposals waiting to be applied or rejected.'),
}).describe('How many items of each kind wait, whatever `kind` keeps.').openapi('InboxCounts')
export type InboxCounts = z.infer<typeof InboxCounts>

/**
 * A page of the inbox, with how many of each kind wait.
 *
 * `total` counts the kind asked for, so it pages the list, while `counts` ignores `kind`, so every tab can show its own.
 */
export const InboxResponse = pageOf(InboxItem).extend({
  total: z.number().int().nonnegative().openapi({ description: 'Items of the asked `kind` matching the filters, before `limit` and `offset` cut the page.' }),
  counts: InboxCounts,
}).openapi('InboxResponse')
export type InboxResponse = z.infer<typeof InboxResponse>
