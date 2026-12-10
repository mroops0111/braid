const OPENINGS: readonly (readonly [RegExp, string])[] = [
  [/^#{1,6}\s/, 'a heading'],
  [/^(?:[-*+]|\d+[.)])\s/, 'a list'],
  [/^>/, 'a quote'],
  [/^(?:```|~~~)/, 'a code block'],
  [/^\|/, 'a table'],
  [/^</, 'HTML'],
]

const MARKERS: readonly (readonly [RegExp, string])[] = [
  [/\*\*[^*]+\*\*|__[^_]+__/, 'bold markers'],
  [/`[^`]+`/, 'a code span'],
  [/\[[^\]]+\]\([^)]+\)/, 'a link'],
  [/^#{1,6}\s/, 'a heading marker'],
]

/**
 * Why the opening block is not a paragraph, or `undefined` when it is.
 * braid checks this itself, since a subedit template cannot ask for a paragraph before the first heading,
 * and a workspace's config must not be able to switch it off.
 */
export function descriptionOpeningProblem(description: string): string | undefined {
  const first = description.trimStart().split('\n', 1)[0] ?? ''
  const opening = OPENINGS.find(([pattern]) => pattern.test(first))
  return opening
    ? `The description opens with ${opening[1]}. Open it with a paragraph of prose, since the graph card previews the first paragraph.`
    : undefined
}

/**
 * The Markdown a plain-text field carries, or `undefined` when it carries none.
 * subedit reads only Markdown, so it has no notion of a field that must hold none.
 */
export function plainTextMarkdown(text: string): string | undefined {
  return MARKERS.find(([pattern]) => pattern.test(text))?.[1]
}
