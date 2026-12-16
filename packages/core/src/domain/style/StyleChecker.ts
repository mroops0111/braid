import type { Locale, NodeTypeId } from '@braidhq/schema'
import type { StyleConfig, StyleTable } from './StyleConfig.js'

/** One description to check, keyed so its result finds its way back to the operation that carried it. */
export interface StyleDocument {
  readonly key: string
  readonly nodeType: NodeTypeId
  readonly locale: Locale
  readonly text: string
}

/** What a check found that a person has to rewrite, since a mechanical finding is fixed rather than reported. */
export interface StyleFinding {
  readonly key: string
  readonly rule: string
  readonly message: string
  /** 1-based, counted in the description as written. */
  readonly line: number
}

export interface StyleReview {
  /** The text of each document after its mechanical fixes, only for those that changed. */
  readonly fixed: ReadonlyMap<string, string>
  readonly findings: readonly StyleFinding[]
}

/**
 * The prose checker behind the writing style, which subedit is in a deployment.
 *
 * With `fix`, the mechanical fixes are applied first, such as CJK spacing and Title Case,
 * and the findings are those left in the fixed text.
 * Throws when the checker cannot run, which the caller reports without blocking anything.
 */
export interface StyleChecker {
  review: (config: StyleConfig, documents: readonly StyleDocument[], options: { readonly fix: boolean }) => Promise<StyleReview>
}

/**
 * A workspace's own `subedit.toml`, parsed.
 * Resolves to `undefined` when the workspace has none, and throws when the file does not parse.
 */
export interface WorkspaceStyleSource {
  load: (workspaceRoot: string) => Promise<StyleTable | undefined>
}
