import type { ProposalChangeKey, ValidationIssue } from '@braidhq/schema'
import { changeKey } from '../domain/hitl/ProposalDraft.js'

/**
 * The issues a write reports, out of everything validation finds on the draft after it.
 *
 * Those on a target the call named, and those the call newly caused anywhere.
 * An error the graph held is reported on a write to an empty draft, which is the first write and any after a drop emptied it,
 * since it blocks the submit, and the caller would otherwise meet it only there.
 * Anything else was reported already, or was never the draft's doing, and repeating it on every write would fill the caller's context.
 */
export function issuesWorthReporting(input: {
  before: readonly ValidationIssue[]
  after: readonly ValidationIssue[]
  named: readonly ProposalChangeKey[]
  draftWasEmpty: boolean
}): ValidationIssue[] {
  const named = new Set<ProposalChangeKey>(input.named)
  const known = new Set(input.before.map(identity))
  return input.after.filter(issue =>
    targets(issue).some(key => named.has(key))
    || !known.has(identity(issue))
    || (input.draftWasEmpty && issue.severity === 'error'))
}

/** The keys of the node and edge an issue is about. */
function targets(issue: ValidationIssue): ProposalChangeKey[] {
  return [
    ...(issue.nodeId ? [changeKey({ nodeId: issue.nodeId })] : []),
    ...(issue.edgeId ? [changeKey({ edgeId: issue.edgeId })] : []),
  ]
}

/**
 * What makes two issues the same one.
 *
 * The message is part of it, since two issues of one code on one node differ only there, such as two edge types over their cardinality.
 * Its numbers are left out, since a count in the wording moves with the graph while the issue stays the same one.
 */
function identity(issue: ValidationIssue): string {
  return [issue.code, issue.severity, issue.nodeId ?? '', issue.edgeId ?? '', issue.path ?? '', issue.message.replace(/\d+/g, '#')].join('|')
}
