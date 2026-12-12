import type { DocumentGroup, GeneratedView } from '@braidhq/schema'

/**
 * The documents a reader has, gathered under whatever each was written from.
 *
 * A flat list of paths makes a reader parse a filename to know what it is,
 * and says nothing about the node it came from, which is the thing they would think of it by.
 * The subject written to most recently leads, since a reader coming back is usually coming back to what they just made.
 */
export function documentsFrom(views: readonly GeneratedView[]): readonly DocumentGroup[] {
  const gathered = new Map<string, GeneratedView[]>()
  for (const view of views) {
    const key = `${view.kind}/${view.subject}`
    gathered.set(key, [...(gathered.get(key) ?? []), view])
  }

  return [...gathered.values()]
    .flatMap((held): DocumentGroup[] => {
      const [first] = held
      if (first === undefined)
        return []
      return [{
        kind: first.kind,
        subject: first.subject,
        views: [...held].sort((one, other) => one.form.localeCompare(other.form)),
        stale: held.some(view => view.stale),
      }]
    })
    .sort((one, other) => writtenAt(other) - writtenAt(one))
}

/** The subjects whose name or id holds the text, ignoring case. A blank text keeps every subject. */
export function documentsMatching(
  groups: readonly DocumentGroup[],
  nameOf: (subject: string) => string | undefined,
  query: string,
): DocumentGroup[] {
  const needle = query.trim().toLocaleLowerCase()
  if (needle === '')
    return [...groups]
  return groups.filter(group =>
    (nameOf(group.subject) ?? '').toLocaleLowerCase().includes(needle) || group.subject.toLocaleLowerCase().includes(needle))
}

function writtenAt(group: DocumentGroup): number {
  return Math.max(...group.views.map(view => Date.parse(view.writtenAt) || 0))
}
