import type { Locale, NodeTypeId } from '@braidhq/schema'
import type { NodeTypeDescriptor } from '../plugin/OntologyPlugin.js'
import type { DescriptionBlock } from './DescriptionTemplate.js'
import { Locale as LocaleSchema, localize } from '@braidhq/schema'

/** A parsed TOML table, as a workspace's `subedit.toml` reads. */
export interface StyleTable { readonly [key: string]: unknown }

/** One section of a resolved template, in the shape subedit reads under `sections`. */
export interface StyleSection {
  readonly title: string
  readonly hint?: string
  readonly optional?: boolean
  readonly content?: readonly DescriptionBlock[]
  readonly lead?: boolean
  readonly [key: string]: unknown
}

/** The template one node type's descriptions follow, in one language. */
export interface StyleTemplate {
  readonly nodeType: NodeTypeId
  readonly locale: Locale
  readonly sections: readonly StyleSection[]
  /** Template keys beside `sections` a workspace set, such as `strict`. */
  readonly options: StyleTable
}

/**
 * The style one workspace's descriptions are held to, composed from three layers.
 *
 * Braid's defaults come first, the active ontology's per-type templates over them,
 * and the workspace's own `subedit.toml` over both.
 * subedit reads a single config file, so the layers are merged here rather than left to it.
 */
export interface StyleConfig {
  /**
   * Everything but the templates, such as `[subedit]`, `[rules]`, and `[surfaces]`,
   * with the workspace's keys laid over braid's.
   */
  readonly settings: StyleTable
  readonly templates: readonly StyleTemplate[]
  /** What was wrong with the workspace's file, each skipped rather than fatal. */
  readonly problems: readonly string[]
}

/**
 * Braid's own layer, under the ontology's templates and the workspace's file.
 *
 * subedit's defaults already are the house style, so this layer only states what a description is not.
 * It is Markdown alone, and a fenced block in it is an example, not code to lint.
 */
export const DEFAULT_STYLE: StyleTable = {
  surfaces: {
    'comments': 'off',
    'commit-messages': 'off',
    'markdown': { 'code-blocks': false },
  },
}

const LIST_LIKE: readonly DescriptionBlock[] = ['list', 'table']
const BLOCKS: readonly DescriptionBlock[] = ['paragraph', 'list', 'table', 'code', 'quote', 'image']

export function composeStyleConfig(
  nodeTypes: readonly NodeTypeDescriptor[],
  workspace?: StyleTable,
): StyleConfig {
  const problems: string[] = []
  const { templates: workspaceTemplates, ...workspaceSettings } = workspace ?? {}
  const overrides = isTable(workspaceTemplates) ? workspaceTemplates : {}
  if (workspaceTemplates !== undefined && !isTable(workspaceTemplates))
    problems.push('`templates` must be a table of node types, so it was ignored.')

  const knownTypes = new Set<string>(nodeTypes.map(type => type.id))
  for (const name of Object.keys(overrides)) {
    if (!knownTypes.has(name))
      problems.push(`\`[templates.${name}]\` names no node type of this ontology, so it was ignored.`)
  }

  const templates: StyleTemplate[] = []
  for (const type of nodeTypes) {
    const override = overrides[type.id]
    const owned = override === undefined ? undefined : ownTemplates(type.id, override, problems)
    for (const locale of LocaleSchema.options) {
      const own = owned?.get(locale)
      if (own) {
        templates.push(own)
      }
      else if (type.descriptionTemplate) {
        templates.push({
          nodeType: type.id,
          locale,
          options: {},
          sections: type.descriptionTemplate.sections.map(section => ({
            title: localize(section.title, locale),
            hint: section.hint,
            ...(section.optional ? { optional: true } : {}),
            ...(section.content?.length ? { content: section.content } : {}),
            // A list or a table under a card heading is its own frame, so it needs no sentence to introduce it.
            ...(section.content?.some(block => LIST_LIKE.includes(block)) ? { lead: false } : {}),
          })),
        })
      }
    }
  }

  return { settings: mergeTables(DEFAULT_STYLE, workspaceSettings), templates, problems }
}

/** The language a description is written in, by which script outweighs the other, so its headings match its prose. */
export function descriptionLocale(text: string): Locale {
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  const latinWords = text.match(/\p{Script=Latin}+/gu)?.length ?? 0
  // A word weighs as much as two characters of a script set without spaces, as subedit weighs them.
  return han > latinWords * 2 ? 'zh-Hant' : 'en'
}

/**
 * A workspace's own template for one type, in each language it names every heading in.
 *
 * A title given as a string serves every language, and one given as a table of languages serves those it names.
 * A language some heading leaves unnamed keeps the ontology's template, so its descriptions are never held to headings in another language.
 */
function ownTemplates(nodeType: NodeTypeId, raw: unknown, problems: string[]): Map<Locale, StyleTemplate> {
  const templates = new Map<Locale, StyleTemplate>()
  if (!isTable(raw) || !Array.isArray(raw.sections)) {
    problems.push(`\`[templates.${nodeType}]\` needs a \`sections\` list, so the ontology's template stays.`)
    return templates
  }
  // braid binds each template to the documents it writes, so a workspace's own `paths` would name nothing.
  const { sections, paths: _paths, ...options } = raw
  const parsed = (sections as unknown[]).flatMap((section) => {
    const read = workspaceSection(nodeType, section, problems)
    return read ? [read] : []
  })
  for (const locale of LocaleSchema.options) {
    const titled = parsed.flatMap(({ titles, rest }) => {
      const title = titles[locale]
      return title === undefined ? [] : [{ ...rest, title }]
    })
    if (titled.length === parsed.length)
      templates.set(locale, { nodeType, locale, sections: titled, options })
    else
      problems.push(`\`[templates.${nodeType}]\` gives no ${locale} title to every section, so ${locale} descriptions keep the ontology's template.`)
  }
  return templates
}

/** One section of a workspace template, with its title in each language it names, or nothing when it has no usable title. */
function workspaceSection(nodeType: NodeTypeId, raw: unknown, problems: string[]): { titles: Partial<Record<Locale, string>>, rest: Omit<StyleSection, 'title'> } | undefined {
  if (!isTable(raw)) {
    problems.push(`\`[templates.${nodeType}]\` has a section that is not a table, which was left out.`)
    return undefined
  }
  const { title, content, ...rest } = raw
  const titles = sectionTitles(title)
  if (!titles) {
    problems.push(`\`[templates.${nodeType}]\` has a section with no \`title\`, which was left out.`)
    return undefined
  }
  if (content === undefined)
    return { titles, rest }
  if (Array.isArray(content) && content.every(block => BLOCKS.includes(block as DescriptionBlock)))
    return { titles, rest: { ...rest, content: content as DescriptionBlock[] } }
  problems.push(`\`[templates.${nodeType}]\` section "${Object.values(titles)[0]}" has a \`content\` that is not a list of ${BLOCKS.join(', ')}, so it was ignored.`)
  return { titles, rest }
}

function sectionTitles(title: unknown): Partial<Record<Locale, string>> | undefined {
  if (typeof title === 'string')
    return Object.fromEntries(LocaleSchema.options.map(locale => [locale, title]))
  if (!isTable(title))
    return undefined
  const titles = Object.fromEntries(LocaleSchema.options.flatMap(locale => typeof title[locale] === 'string' ? [[locale, title[locale]]] : []))
  return Object.keys(titles).length > 0 ? titles : undefined
}

function mergeTables(base: StyleTable, over: StyleTable): StyleTable {
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(over)) {
    const current = merged[key]
    merged[key] = isTable(current) && isTable(value) ? mergeTables(current, value) : value
  }
  return merged
}

function isTable(value: unknown): value is StyleTable {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
