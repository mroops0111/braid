/**
 * The first sentence of a piece of prose, for a row or header that has room for one.
 *
 * A line break ends it too, since a run's failure or rationale often opens with a line of its own.
 * A Latin stop ends a sentence only before a space, so a path or a version number is not cut. A CJK stop needs no space.
 */
export function firstSentence(text: string): string {
  const line = text.trim().split('\n', 1)[0] ?? ''
  const match = /^.*?(?:[.!?](?=\s|$)|[。！？])/u.exec(line)
  return (match ? match[0] : line).trim()
}
