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
    for (const locale of LocaleSchema.options) {
      const own = override === undefined ? undefined : workspaceTemplate(type.id, locale, override, problems)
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

function workspaceTemplate(nodeType: NodeTypeId, locale: Locale, raw: unknown, problems: string[]): StyleTemplate | undefined {
  if (!isTable(raw) || !Array.isArray(raw.sections)) {
    if (locale === LocaleSchema.options[0])
      problems.push(`\`[templates.${nodeType}]\` needs a \`sections\` list, so the ontology's template stays.`)
    return undefined
  }
  // braid binds each template to the documents it writes, so a workspace's own `paths` would name nothing.
  const { sections, paths: _paths, ...options } = raw
  const valid = (sections as unknown[]).filter((section): section is StyleSection =>
    isTable(section) && typeof section.title === 'string')
  if (valid.length !== sections.length && locale === LocaleSchema.options[0])
    problems.push(`\`[templates.${nodeType}]\` has a section with no \`title\`, which was left out.`)
  return { nodeType, locale, sections: valid, options }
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
