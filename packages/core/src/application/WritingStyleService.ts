import type { GraphOperation, ModelSnapshot, ValidationCode, ValidationIssue } from '@braidhq/schema'
import type { PluginRegistry } from '../domain/plugin/PluginRegistry.js'
import type { StyleChecker, StyleDocument, WorkspaceStyleSource } from '../domain/style/StyleChecker.js'
import type { StyleConfig } from '../domain/style/StyleConfig.js'
import type { WrittenNode } from '../domain/style/writtenNodes.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import { descriptionOpeningProblem, plainTextMarkdown } from '../domain/style/descriptionChecks.js'
import { composeStyleConfig, descriptionLocale } from '../domain/style/StyleConfig.js'
import { renderWritingGuide } from '../domain/style/writingGuide.js'
import { replaceDescriptions, writtenNodes } from '../domain/style/writtenNodes.js'

export interface WritingStyleServiceDeps {
  pluginRegistry: PluginRegistry
  /** Absent where subedit cannot run, which leaves only braid's own checks. */
  checker?: StyleChecker
  source?: WorkspaceStyleSource
}

/**
 * Holds what a proposal writes to the workspace's writing style.
 *
 * Every finding is a warning or a note, so the style never refuses a proposal.
 * It reads only the nodes the operations write, since a style change must not light up every node already in the graph.
 */
export class WritingStyleService {
  constructor(private readonly deps: WritingStyleServiceDeps) {}

  async config(workspace: Workspace): Promise<StyleConfig> {
    const ontology = this.deps.pluginRegistry.findOntology(workspace.productManifest.ontologyId)
    let own
    let loadProblem: string | undefined
    try {
      own = await this.deps.source?.load(workspace.rootPath)
    }
    catch (error) {
      loadProblem = `The workspace's \`subedit.toml\` could not be read, so its settings were ignored. ${error instanceof Error ? error.message : String(error)}`
    }
    const config = composeStyleConfig(ontology?.nodeTypes ?? [], own)
    return loadProblem ? { ...config, problems: [loadProblem, ...config.problems] } : config
  }

  async guide(workspace: Workspace): Promise<string> {
    return renderWritingGuide(await this.config(workspace))
  }

  /**
   * The operations with the mechanical fixes applied to every description they write.
   *
   * What is left for a rewrite is `review`'s to report, so a caller that both fixes and reports asks each once.
   * An operation with nothing fixed comes back as it was, so a caller tells the fixed ones by identity.
   */
  async polish(workspace: Workspace, snapshot: ModelSnapshot, operations: readonly GraphOperation[]): Promise<readonly GraphOperation[]> {
    const { fixed } = await this.run(workspace, snapshot, operations, true)
    return fixed.size > 0 ? replaceDescriptions(operations, fixed) : operations
  }

  /** Report what the operations' descriptions still need, without changing them. */
  async review(workspace: Workspace, snapshot: ModelSnapshot, operations: readonly GraphOperation[]): Promise<readonly ValidationIssue[]> {
    return (await this.run(workspace, snapshot, operations, false)).issues
  }

  private async run(
    workspace: Workspace,
    snapshot: ModelSnapshot,
    operations: readonly GraphOperation[],
    fix: boolean,
  ): Promise<{ fixed: ReadonlyMap<string, string>, issues: ValidationIssue[] }> {
    const written = writtenNodes(operations, snapshot)
    const issues: ValidationIssue[] = []
    for (const node of written) {
      const markdown = node.name === undefined ? undefined : plainTextMarkdown(node.name)
      if (markdown)
        issues.push(issue('style.markdown-in-plain-text', `The name "${node.name}" carries ${markdown}, which shows as raw characters, since a name is plain text.`, node))
      const opening = node.description === undefined ? undefined : descriptionOpeningProblem(node.description)
      if (opening)
        issues.push(issue('style.description-opening', opening, node))
    }

    const documents: StyleDocument[] = written.flatMap(node => node.description !== undefined && node.nodeType !== undefined
      ? [{ key: node.key, nodeType: node.nodeType, locale: descriptionLocale(node.description), text: node.description }]
      : [])
    if (!this.deps.checker || documents.length === 0)
      return { fixed: new Map(), issues }

    try {
      const review = await this.deps.checker.review(await this.config(workspace), documents, { fix })
      const byKey = new Map(written.map(node => [node.key, node]))
      for (const finding of review.findings) {
        const node = byKey.get(finding.key)
        issues.push({
          ...issue(`style.${finding.rule}`, finding.message, node),
          path: `description:${finding.line}`,
        })
      }
      return { fixed: review.fixed, issues }
    }
    catch (error) {
      issues.push({
        code: 'style.unavailable' as ValidationCode,
        severity: 'info',
        message: `The writing-style check could not run, so these descriptions were not checked. ${error instanceof Error ? error.message : String(error)}`,
      })
      return { fixed: new Map(), issues }
    }
  }
}

function issue(code: string, message: string, node: WrittenNode | undefined): ValidationIssue {
  return {
    code: code as ValidationCode,
    severity: 'warning',
    message: node?.name ? `${message} (${node.name})` : message,
    ...(node?.nodeId ? { nodeId: node.nodeId } : {}),
  }
}
