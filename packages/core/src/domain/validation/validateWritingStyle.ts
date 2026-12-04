import type {
  CardTemplate,
  ContentLanguage,
  GraphNode,
  StyleCheckId,
  StyleCheckLevel,
  ValidationCode,
  ValidationIssue,
  ValidationSeverity,
  WritingStyle,
} from '@braidhq/schema'
import type { DescriptionBlock } from './descriptionBlocks.js'
import { LABEL_LINE, proseLines, splitBlocks, stripInline } from './descriptionBlocks.js'

/**
 * The defaults are the shipped style.
 * Checks every workspace can live with start as warnings, and house rules start off until a workspace opts in.
 */
const DEFAULT_LEVELS: Readonly<Record<StyleCheckId, StyleCheckLevel>> = {
  'language': 'warning',
  'template': 'warning',
  'unstructured-long': 'warning',
  'punctuation': 'off',
  'cjk-spacing': 'off',
  'fullwidth-parens': 'off',
}

/** Past this many characters a description reads as an essay unless something breaks it up. */
const LONG_DESCRIPTION = 600

const EXCERPT_LENGTH = 60

const HAN = /\p{Script=Han}/gu
const LATIN_WORD = /[a-z]{2,}/gi
const CJK_ASCII_ADJACENT = /\p{Script=Han}[a-z0-9]|[a-z0-9]\p{Script=Han}/iu

/**
 * Characters only one Chinese script uses, as simplified and traditional pairs.
 * A short list of common ones is enough, since text in the wrong script uses many of them at once.
 */
// How much text in the other language a line needs before it counts, in characters or words.
// A name is short, so two already decide it, while a sentence may quote a term or two.
const LINE_MINIMUM = 4
const NAME_MINIMUM = 2

const SCRIPT_PAIRS = '这這们們说說为為对對时時会會发發应應实實现現过過还還进進动動关關点點个個设設计計务務数數据據库庫统統页頁规規则則订訂单單产產业業来來问問题題与與级級员員门門开開无無资資证證认認权權请請让讓从從东東车車长長间間种種处處报報线線网網结結构構条條状狀态態编編辑輯选選择擇项項'
const SIMPLIFIED_ONLY = new Set([...SCRIPT_PAIRS].filter((_, index) => index % 2 === 0))
const TRADITIONAL_ONLY = new Set([...SCRIPT_PAIRS].filter((_, index) => index % 2 === 1))

type Level = (check: StyleCheckId) => ValidationSeverity | undefined

/**
 * Checks the human-facing text of the nodes a proposal writes against the workspace's writing style.
 *
 * Runs on the touched nodes only, never the whole graph,
 * because a workspace that tightens its style must not have every older node block its next proposal.
 * Two checks protect how Studio renders a node and always run as warnings,
 * markdown in the plain-text `name` and a `description` that opens with anything but prose.
 */
export function validateWritingStyle(nodes: readonly GraphNode[], style: WritingStyle = {}): readonly ValidationIssue[] {
  const level: Level = (check) => {
    const chosen = style.checks?.[check] ?? DEFAULT_LEVELS[check]
    return chosen === 'off' ? undefined : chosen
  }
  return nodes.flatMap(node => checkNode(node, style, level))
}

function checkNode(node: GraphNode, style: WritingStyle, level: Level): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const report = (code: string, severity: ValidationSeverity, path: 'name' | 'description', message: string): void => {
    issues.push({ code: `style.${code}` as ValidationCode, severity, message: `Node "${node.name}" ${message}`, nodeId: node.id, path })
  }

  if (/\*\*|__|`|^#{1,6}\s|\[[^\]]*\]\([^)]*\)/.test(node.name))
    report('markdown-in-name', 'warning', 'name', 'has markdown in its name, which renders as raw characters. Keep markdown to the description.')

  const blocks = splitBlocks(node.description ?? '')
  const first = blocks[0]
  if (first && (first.kind !== 'paragraph' || LABEL_LINE.test(first.lines[0]!)))
    report('first-block-not-prose', 'warning', 'description', `opens its description with a ${first.kind === 'paragraph' ? 'label' : first.kind}. The Graph view card previews the first paragraph, so open with a prose paragraph.`)

  const languageLevel = level('language')
  if (style.language && languageLevel) {
    const nameFinding = languageFinding([stripInline(node.name)], style.language, NAME_MINIMUM)
    if (nameFinding)
      report('language', languageLevel, 'name', `has a name ${nameFinding}`)
    const descriptionFinding = languageFinding(blocks.flatMap(proseLines), style.language, LINE_MINIMUM)
    if (descriptionFinding)
      report('language', languageLevel, 'description', `has a description ${descriptionFinding}`)
  }

  const template = style.templates?.[node.type]
  const templateLevel = level('template')
  if (template && templateLevel && node.description) {
    const missing = missingSections(node.description, template)
    if (missing.length > 0)
      report('template-missing-section', templateLevel, 'description', `is missing the required ${missing.map(title => `"${title}"`).join(', ')} section${missing.length > 1 ? 's' : ''} of the ${node.type} template. Open each with its title in bold on its own line.`)
  }

  const longLevel = level('unstructured-long')
  if (longLevel && (node.description?.length ?? 0) > LONG_DESCRIPTION && blocks.every(block => block.kind === 'paragraph' && !LABEL_LINE.test(block.lines[0]!)))
    report('unstructured-long', longLevel, 'description', `has a ${node.description!.length}-character description in paragraphs alone. Put enumerations in a list or table and flows in a mermaid diagram.`)

  const prose = blocks.filter(isProse).flatMap(proseLines)
  const punctuationLevel = level('punctuation')
  if (punctuationLevel) {
    for (const finding of punctuationFindings(prose))
      report('punctuation', punctuationLevel, 'description', finding)
  }

  const spacingLevel = level('cjk-spacing')
  const unspaced = spacingLevel && [node.name, ...prose].find(line => CJK_ASCII_ADJACENT.test(line))
  if (spacingLevel && unspaced)
    report('cjk-spacing', spacingLevel, unspaced === node.name ? 'name' : 'description', `puts Chinese next to Latin letters or digits with no space, as in "${excerpt(unspaced)}".`)

  const parensLevel = level('fullwidth-parens')
  if (parensLevel) {
    if (/[（）]/.test(node.name))
      report('fullwidth-parens', parensLevel, 'name', 'uses full-width parentheses in its name. Use half-width ones.')
    if (prose.some(line => /[（）]/.test(line)))
      report('fullwidth-parens', parensLevel, 'description', 'uses full-width parentheses in its description. Use half-width ones.')
  }

  return issues
}

function isProse(block: DescriptionBlock): boolean {
  return block.kind === 'paragraph' || block.kind === 'list' || block.kind === 'quote'
}

/**
 * Says how the text strays from the declared language, or nothing when it does not.
 *
 * Each line is judged alone, so one English paragraph in a Chinese description still shows.
 * A parenthetical is skipped, because `建立訂單 (CreateOrder)` is how a code name is meant to appear.
 * A Chinese line may carry Latin terms, and is judged English only when Latin words outnumber its characters.
 */
function languageFinding(lines: readonly string[], language: ContentLanguage, minimum: number): string | undefined {
  const judged = lines.map(line => line.replace(/\([^)]*\)|（[^）]*）/g, ' '))
  const strays = judged.filter((line) => {
    const han = line.match(HAN)?.length ?? 0
    const words = line.match(LATIN_WORD)?.length ?? 0
    return language === 'en'
      ? han >= minimum && han > words * 2
      : words >= minimum && han < words
  })
  if (strays.length > 0) {
    const expected = language === 'en' ? 'English' : 'Chinese'
    return `with ${strays.length} line${strays.length > 1 ? 's' : ''} not in ${expected}, starting "${excerpt(strays[0]!)}". The workspace stores ${expected} text only, and translation happens when it is shown.`
  }
  if (language === 'en')
    return undefined
  const foreign = language === 'zh-Hant' ? SIMPLIFIED_ONLY : TRADITIONAL_ONLY
  const found = [...new Set([...judged.join('')].filter(char => foreign.has(char)))]
  if (found.length < 2)
    return undefined
  const [wanted, wrong] = language === 'zh-Hant' ? ['Traditional', 'Simplified'] : ['Simplified', 'Traditional']
  return `in ${wrong} characters (${found.slice(0, 5).join(' ')}) where the workspace writes ${wanted} Chinese.`
}

function missingSections(description: string, template: CardTemplate): readonly string[] {
  const lines = description.split('\n').map(line => line.trim())
  return template.sections
    .filter(section => section.required)
    .filter(section => !lines.some(line => line.startsWith(`**${section.title}**`)))
    .map(section => section.title)
}

function punctuationFindings(prose: readonly string[]): readonly string[] {
  const kinds = [
    { pattern: /—|――| -- /, what: 'an em-dash' },
    { pattern: /[;；]/, what: 'a semicolon' },
    { pattern: /(?<!\d)[:：](?!\d)\s*\S/, what: 'a mid-sentence colon' },
  ]
  return kinds.flatMap(({ pattern, what }) => {
    const hit = prose.find(line => pattern.test(line))
    return hit ? [`uses ${what} in prose, as in "${excerpt(hit)}". Split the sentence, or use a list for an enumeration.`] : []
  })
}

function excerpt(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, ' ')
  return trimmed.length > EXCERPT_LENGTH ? `${trimmed.slice(0, EXCERPT_LENGTH)}…` : trimmed
}
