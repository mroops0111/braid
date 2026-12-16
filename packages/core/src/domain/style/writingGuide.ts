import type { NodeTypeId } from '@braidhq/schema'
import type { StyleConfig, StyleSection, StyleTemplate } from './StyleConfig.js'

/**
 * The writing style as a document a skill reads before it writes a description.
 * Rendered from the same config the server checks against, so the prompt and the check cannot drift apart.
 */
export function renderWritingGuide(config: StyleConfig): string {
  const lines: string[] = [
    '# Writing Style',
    '',
    'The form every `node.description` in this workspace takes. It is composed from braid\'s defaults, the ontology\'s templates, and the workspace\'s own `subedit.toml`, and the server checks each description you submit against it.',
    '',
    'The server applies the mechanical fixes itself, such as the space between CJK and Latin text, half-width parentheses, Title Case in headings and list labels, and one source line per paragraph, so spend no effort on them. What needs a rewrite comes back as a warning with the put\'s issues, and stays on the review pane. A warning never blocks a put or a submit, so fix it only when the fix is clear from your sources.',
    '',
    '## Form',
    '',
    '- **Opening**: the description opens with one paragraph of prose that says what the node is, since the graph card previews it.',
    '- **Sections**: after it come only the sections the type\'s template lists below, each as a `##` heading, in the order listed, with the heading in the language the description is written in.',
    '- **Lists and Tables**: a section the template holds as a list or a table puts it straight under its heading. Any other section opens with prose, and a list, a table, or a diagram inside it follows a sentence that states what it shows, such as "A failure to write the log does not stop the action it describes.", never one that only announces it, such as "A few points follow."',
    '- **Grounding**: leave out a section your sources do not ground, and never invent content to fill one. A required section the sources cannot fill stays missing, and its warning tells the reviewer what is still unknown.',
    '- **Edges**: do not open a section only to name what an edge already holds, such as the actor that issues a command or the event it emits. Write the section when it adds what the graph cannot hold, such as when something happens or what a person sees.',
    '- **Punctuation**: no colon in mid-sentence, no semicolon, and no em dash or arrow in prose. Split the sentence instead.',
    '- **List Labels**: a list item that opens with a label sets it in bold and Title Case, as `- **Label**: text`.',
  ]

  const byType = new Map<NodeTypeId, StyleTemplate[]>()
  for (const template of config.templates)
    byType.set(template.nodeType, [...(byType.get(template.nodeType) ?? []), template])

  if (byType.size > 0) {
    lines.push('', '## Templates', '', 'A type not listed here takes no template, so its sections are free.')
    for (const [nodeType, templates] of byType) {
      // A workspace may name one language's headings and not another's, which then keeps the ontology's, so the rows need not line up.
      const [first] = templates
      const aligned = first !== undefined && templates.every(template => sameShape(template, first))
      if (aligned)
        lines.push('', `### \`${nodeType}\``, '', ...templateTable(templates))
      else
        templates.forEach(template => lines.push('', `### \`${nodeType}\` (${template.locale})`, '', ...templateTable([template])))
    }
  }

  const off = switchedOff(config)
  if (off.length > 0 || config.problems.length > 0) {
    lines.push('', '## This Workspace', '')
    for (const rule of off)
      lines.push(`- **Not Checked**: \`${rule}\` is switched off here.`)
    for (const problem of config.problems)
      lines.push(`- **Config Problem**: ${problem}`)
  }

  return `${lines.join('\n')}\n`
}

/** One table of a type's sections, a heading column for each language given. */
function templateTable(templates: readonly StyleTemplate[]): string[] {
  const [first] = templates
  if (!first)
    return []
  const rows = [
    `| ${templates.map(template => `Heading (${template.locale})`).join(' | ')} | Required | Holds |`,
    `|${' --- |'.repeat(templates.length + 2)}`,
  ]
  first.sections.forEach((section, index) => {
    const titles = templates.map(template => template.sections[index]?.title ?? section.title)
    rows.push(`| ${titles.join(' | ')} | ${section.optional ? 'No' : 'Yes'} | ${holds(section)} |`)
  })
  return rows
}

/** Whether two languages' templates differ only in their headings. */
function sameShape(left: StyleTemplate, right: StyleTemplate): boolean {
  return left.sections.length === right.sections.length
    && left.sections.every((section, index) => {
      const other = right.sections[index]!
      return section.optional === other.optional && holds(section) === holds(other)
    })
}

function holds(section: StyleSection): string {
  const content = section.content?.length ? ` As a ${section.content.join(' and a ')}.` : ''
  return `${section.hint ?? ''}${content}`.replaceAll('|', '\\|').trim()
}

function switchedOff(config: StyleConfig): string[] {
  const rules = config.settings.rules
  if (typeof rules !== 'object' || rules === null)
    return []
  return Object.entries(rules)
    .filter(([, value]) => value === 'off' || (typeof value === 'object' && value !== null && (value as { severity?: unknown }).severity === 'off'))
    .map(([rule]) => rule)
}
