import type { Workspace } from '../workspace/Workspace.js'
import { SUPPORTED_LOCALES } from '@braidhq/schema'

/**
 * What every run in a workspace is told before it begins, whatever skill it runs and whichever agent runs it.
 *
 * Decided here once, so a skill never repeats a workspace setting, and an agent binding only places the lines.
 */
export function standingInstructions(workspace: Workspace): readonly string[] {
  return workspace.productManifest.language ? [languageInstruction(workspace)] : []
}

function languageInstruction(workspace: Workspace): string {
  const language = SUPPORTED_LOCALES.find(locale => locale.code === workspace.language)
  return [
    `This workspace writes for people in ${language?.label ?? workspace.language} (${workspace.language}).`,
    'Write node descriptions and their section headings, descriptive node names, clarification questions and their candidates, proposal rationales, and answers in it.',
    'A node name that matches a code identifier stays that identifier.',
    'Skill instructions, ids, field keys, tool arguments, and code identifiers stay as they are.',
  ].join(' ')
}
