import type { Locale } from '@braidhq/schema'
import type { Workspace } from '../workspace/Workspace.js'
import { SUPPORTED_LOCALES } from '@braidhq/schema'

/**
 * What every run in a workspace is told, whatever skill it runs and whichever agent runs it.
 *
 * Decided here once, so a skill never repeats a workspace setting, and an agent binding only places the lines.
 * What a setting means for a skill's own output, such as which names follow the language, is the skill's to say.
 */
export function standingInstructions(workspace: Workspace): readonly string[] {
  const language = workspace.language
  return language ? [languageInstruction(language)] : []
}

function languageInstruction(language: Locale): string {
  const label = SUPPORTED_LOCALES.find(locale => locale.code === language)?.label ?? language
  return `This workspace writes for people in ${label} (${language}). Write what people read in it. Ids, field keys, tool arguments, and code identifiers stay as they are.`
}
