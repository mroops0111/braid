import type { NodeId, RunRecord, SessionGroup, SessionMetadata } from '@braidhq/schema'
import { NODE_REFERENCE_KIND, scanReferences } from '@braidhq/schema'

/**
 * Every run gathered into the conversation it belongs to, the latest conversation first.
 *
 * Sorts the records itself, because a repository promises no order,
 * and a conversation's first run is what names it and says who started it.
 */
export function groupBySession(
  records: readonly RunRecord[],
  sessionTitles: readonly SessionMetadata[] = [],
): SessionGroup[] {
  const titleMap = new Map<string, string | null>(sessionTitles.map(m => [m.sessionId, m.title]))
  const groups = new Map<string, SessionGroup>()
  const orphans: SessionGroup[] = []
  // Oldest first, so a session's runs replay top to bottom and its first run is the one that opened it.
  const chronological = [...records].sort((one, other) => one.startedAt.localeCompare(other.startedAt))
  for (const record of chronological) {
    if (!record.sessionId) {
      orphans.push({
        groupId: record.runId,
        sessionId: null,
        records: [record],
        firstPrompt: record.args,
        skillId: record.skillId,
        lastStartedAt: record.startedAt,
        title: null,
        startedBy: record.startedBy ?? null,
      })
      continue
    }
    const existingGroup = groups.get(record.sessionId)
    if (existingGroup) {
      existingGroup.records.push(record)
      existingGroup.lastStartedAt = record.startedAt
    }
    else {
      groups.set(record.sessionId, {
        groupId: record.sessionId,
        sessionId: record.sessionId,
        records: [record],
        firstPrompt: record.args,
        skillId: record.skillId,
        lastStartedAt: record.startedAt,
        title: titleMap.get(record.sessionId) ?? null,
        startedBy: record.startedBy ?? null,
      })
    }
  }
  return [...groups.values(), ...orphans].sort((a, b) => b.lastStartedAt.localeCompare(a.lastStartedAt))
}

/**
 * The conversations whose title or opening question holds the text, ignoring case.
 *
 * Both are searched, since a renamed conversation is still remembered by what was asked.
 * A mention is searched by the name `nameOf` gives its node as well as by its raw token,
 * since the name is what the list shows and what a reader types.
 */
export function sessionGroupsMatching(
  groups: readonly SessionGroup[],
  query: string,
  nameOf: (nodeId: NodeId) => string | undefined = () => undefined,
): SessionGroup[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle)
    return [...groups]
  const holds = (text: string): boolean =>
    text.toLocaleLowerCase().includes(needle) || readable(text, nameOf).toLocaleLowerCase().includes(needle)
  return groups.filter(group => holds(group.title ?? '') || holds(group.firstPrompt))
}

/** The text with each node mention read as its node's name, leaving a mention of an unknown node as written. */
function readable(text: string, nameOf: (nodeId: NodeId) => string | undefined): string {
  let read = ''
  let cursor = 0
  for (const match of scanReferences(text)) {
    const name = match.reference.kind === NODE_REFERENCE_KIND ? nameOf(match.reference.id as NodeId) : undefined
    read += text.slice(cursor, match.start) + (name ?? text.slice(match.start, match.end))
    cursor = match.end
  }
  return read + text.slice(cursor)
}
