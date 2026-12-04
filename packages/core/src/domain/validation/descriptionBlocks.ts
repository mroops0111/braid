export type BlockKind = 'paragraph' | 'list' | 'table' | 'heading' | 'quote' | 'fence'

export interface DescriptionBlock {
  readonly kind: BlockKind
  readonly lines: readonly string[]
}

const FENCE = /^\s*(?:```|~~~)/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/
const TABLE_ROW = /^\s*\|/
const HEADING = /^\s*#{1,6}\s/
const QUOTE = /^\s*>/

/**
 * Just enough markdown structure for the style checks, rather than a full parser.
 * A description splits into blocks at blank lines, with fenced code kept whole.
 */
export function splitBlocks(markdown: string): readonly DescriptionBlock[] {
  const blocks: DescriptionBlock[] = []
  let current: string[] = []
  let inFence = false

  const flush = (): void => {
    if (current.length > 0)
      blocks.push({ kind: kindOf(current), lines: current })
    current = []
  }

  for (const line of markdown.split('\n')) {
    if (inFence) {
      current.push(line)
      if (FENCE.test(line)) {
        inFence = false
        flush()
      }
      continue
    }
    if (FENCE.test(line)) {
      flush()
      inFence = true
      current.push(line)
      continue
    }
    if (line.trim() === '') {
      flush()
      continue
    }
    current.push(line)
  }
  flush()
  return blocks
}

function kindOf(lines: readonly string[]): BlockKind {
  const first = lines[0]!
  if (FENCE.test(first))
    return 'fence'
  if (HEADING.test(first))
    return 'heading'
  if (QUOTE.test(first))
    return 'quote'
  if (TABLE_ROW.test(first))
    return 'table'
  if (LIST_ITEM.test(first))
    return 'list'
  return 'paragraph'
}

/** A line holding nothing but a bold label, the way a template section opens. */
export const LABEL_LINE = /^\s*\*\*[^*]+\*\*:?\s*$/

/**
 * The prose a person reads in a block, one entry per line.
 *
 * List markers and a leading label go, since a label colon is structure rather than prose.
 * Table separator rows and fenced code yield nothing.
 */
export function proseLines(block: DescriptionBlock): readonly string[] {
  if (block.kind === 'fence')
    return []
  return block.lines
    .filter(line => !LABEL_LINE.test(line))
    .filter(line => !(block.kind === 'table' && /^[\s|:-]+$/.test(line)))
    .map(line => stripInline(stripLead(line)))
    .filter(line => line.trim() !== '')
}

// A list item may open with a short plain label, `Owner: the buyer`, while a paragraph may not,
// so a colon early in a sentence still counts as prose.
function stripLead(line: string): string {
  if (LIST_ITEM.test(line))
    return line.replace(LIST_ITEM, '').replace(/^(?:\*\*[^*]{1,40}\*\*|[^\s:：*][^:：]{0,29})[:：]\s*/, '')
  return line
    .replace(/^\s*(?:#{1,6}|>)\s*/, '')
    .replace(/^\s*\*\*[^*]{1,40}\*\*[:：]\s*/, '')
}

/** Removes inline code, node tokens, URLs, link targets, and emphasis markers. */
export function stripInline(text: string): string {
  return text
    .replace(/`[^`]*`/g, ' ')
    .replace(/@node:\S+/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\*\*|__|(?<!\w)[*_](?!\s)|(?<!\s)[*_](?!\w)/g, '')
    .replace(/\|/g, ' ')
}
