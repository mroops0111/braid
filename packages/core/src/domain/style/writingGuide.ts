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
    'The server applies the mechanical fixes itself, such as the space between CJK and Latin text, half-width parentheses, Title Case in headings and list labels, and one source line per paragraph, so spend no effort on them. What needs a rewrite comes back as a warning on the review pane. A warning never blocks a proposal, so fix it only when the fix is clear from your sources.',
    '',
    '## Form',
    '',
    '- **Opening**: the description opens with one paragraph of prose that says what the node is, since the graph card previews it.',
    '- **Sections**: after it come only the sections the type\'s template lists below, each as a `###` heading, in the order listed, with the heading in the language the description is written in.',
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
      const [first] = templates
      if (!first)
        continue
      lines.push('', `### \`${nodeType}\``, '')
      const languages = templates.map(template => template.locale)
      lines.push(`| ${languages.map(locale => `Heading (${locale})`).join(' | ')} | Required | Holds |`)
      lines.push(`|${' --- |'.repeat(languages.length + 2)}`)
      first.sections.forEach((section, index) => {
        const titles = templates.map(template => template.sections[index]?.title ?? section.title)
        lines.push(`| ${titles.join(' | ')} | ${section.optional ? 'No' : 'Yes'} | ${holds(section)} |`)
      })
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
