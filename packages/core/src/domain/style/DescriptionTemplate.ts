import type { LocalizedText } from '@braidhq/schema'

/** A kind of block a section must hold, named as subedit names it. */
export type DescriptionBlock = 'paragraph' | 'list' | 'table' | 'code' | 'quote' | 'image'

export interface DescriptionSection {
  /** The `###` heading, in each language a description may be written in. */
  readonly title: LocalizedText
  /** What the section holds, which the writing guide shows the agent and a missing-section finding repeats. */
  readonly hint: string
  /** Whether a description may leave the section out. Most may, since a run writes only what its sources ground. */
  readonly optional?: boolean
  /** The blocks the section must hold, such as a list. */
  readonly content?: readonly DescriptionBlock[]
}

/**
 * The shape of one node type's description, after its opening paragraph.
 *
 * The sections come in this order, each as a `###` heading, and no other heading may sit among them.
 * A type whose descriptions are only prose still lists a trailing notes section,
 * since a template that lists none leaves the description free.
 */
export interface DescriptionTemplate {
  readonly sections: readonly DescriptionSection[]
}
