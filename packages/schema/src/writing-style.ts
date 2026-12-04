import { z } from 'zod'
import { NodeTypeId } from './ontology.js'

/**
 * The one language a workspace stores its generated text in.
 *
 * Translation for a reader of another language happens when the text is shown, never as a second stored copy,
 * so one node never carries two versions that can drift apart.
 * The Chinese variants are separate, since a model asked for Chinese drifts between the two scripts.
 */
export const ContentLanguage = z.enum(['en', 'zh-Hant', 'zh-Hans']).describe('The language generated text is stored in. `zh-Hant` is Traditional Chinese, `zh-Hans` Simplified.')
export type ContentLanguage = z.infer<typeof ContentLanguage>

/**
 * The style checks a workspace can tune.
 *
 * Two checks are deliberately absent,
 * a plain-text `name` carrying markdown and a `description` opening with anything but prose.
 * Both protect how Studio renders a node, so a workspace cannot switch them off, and they always report as warnings.
 */
export const StyleCheckId = z.enum([
  'language',
  'template',
  'unstructured-long',
  'punctuation',
  'cjk-spacing',
  'fullwidth-parens',
]).describe([
  'One tunable style check.',
  '`language` flags text outside the declared language, `template` a card missing a required section,',
  '`unstructured-long` a long description with no list, table, or diagram,',
  '`punctuation` an em-dash, semicolon, or mid-sentence colon in prose,',
  '`cjk-spacing` Chinese next to Latin letters or digits with no space between,',
  'and `fullwidth-parens` full-width parentheses.',
].join(' '))
export type StyleCheckId = z.infer<typeof StyleCheckId>

export const StyleCheckLevel = z.enum(['off', 'warning', 'error']).describe('`error` blocks the proposal the way any validation error does, `warning` shows on the review pane, `off` skips the check.')
export type StyleCheckLevel = z.infer<typeof StyleCheckLevel>

export const CardSection = z.object({
  title: z.string().min(1).max(60).describe('The label a description writes in bold on its own line to open this section.'),
  required: z.boolean().default(false).describe('Whether every description of this type must carry the section. Leave it off for a section the source may not ground.'),
  hint: z.string().max(300).optional().describe('What the section covers, for the agent writing it.'),
}).describe('One labelled section of a card template.')
export type CardSection = z.infer<typeof CardSection>

export const CardTemplate = z.object({
  sections: z.array(CardSection).min(1).describe('The sections after the opening prose paragraph, in the order they appear.'),
}).describe('The skeleton a node type\'s description follows. The opening paragraph stays unlabelled prose, since the Graph view card previews it.')
export type CardTemplate = z.infer<typeof CardTemplate>

export const ExternalStyleCheck = z.object({
  command: z.string().min(1).describe('A shell command the agent runs with a directory of draft descriptions appended as its last argument. It reports findings on its output and exits non-zero when it has any.'),
}).describe('A checker the agent runs over its drafts before it submits them. Braid depends on no checker, and a workspace without this runs none.')
export type ExternalStyleCheck = z.infer<typeof ExternalStyleCheck>

/**
 * How a workspace wants its generated text written.
 *
 * The agent reads all of it, and the server validator enforces the parts a program can check.
 * The precedence is fixed in the skill layer's `content-conventions.md`,
 * so this declaration narrows the shipped defaults and never overrides an ontology's topic list or a server hard cap.
 */
export const WritingStyle = z.object({
  language: ContentLanguage.optional().describe('The language every generated name and description is written in, whatever language its source used. Absent follows each source\'s own language.'),
  guide: z.string().min(1).optional().describe('Path to a prose style guide inside the workspace, relative to its root, which the agent reads before writing.'),
  templates: z.record(NodeTypeId, CardTemplate).optional().describe('A card template per node type. A type without one follows the shipped default skeleton.'),
  checks: z.partialRecord(StyleCheckId, StyleCheckLevel).optional().describe('Per-check levels. An absent check keeps its default.'),
  externalCheck: ExternalStyleCheck.optional(),
}).describe('The workspace\'s writing style for generated text.')
export type WritingStyle = z.infer<typeof WritingStyle>
