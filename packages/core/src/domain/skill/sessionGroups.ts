import type { RunRecord, SessionGroup, SessionMetadata } from '@braidhq/schema'

export function groupBySession(
  records: readonly RunRecord[],
  sessionTitles: readonly SessionMetadata[] = [],
): SessionGroup[] {
  const titleMap = new Map<string, string | null>(sessionTitles.map(m => [m.sessionId, m.title]))
  const groups = new Map<string, SessionGroup>()
  const orphans: SessionGroup[] = []
  // Records arrive newest-first from the API.
  // We want oldest-first inside a session, so the replay reads top-to-bottom in chronological order.
  for (const record of [...records].reverse()) {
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
 * Both are searched, since a renamed conversation is still remembered by what was asked.
 */
export function sessionGroupsMatching(groups: readonly SessionGroup[], query: string): SessionGroup[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle)
    return [...groups]
  const holds = (text: string): boolean => text.toLocaleLowerCase().includes(needle)
  return groups.filter(group => holds(group.title ?? '') || holds(group.firstPrompt))
}
