import type { GraphNodeCreate, GraphNodePatch, GraphOperation, ModelSnapshot, NodeId, NodeTypeId, ValidationCode, ValidationIssue } from '@braidhq/schema'
import type { PluginRegistry } from '../domain/plugin/PluginRegistry.js'
import type { StyleChecker, StyleDocument, WorkspaceStyleSource } from '../domain/style/StyleChecker.js'
import type { StyleConfig } from '../domain/style/StyleConfig.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import { descriptionOpeningProblem, plainTextMarkdown } from '../domain/style/descriptionChecks.js'
import { composeStyleConfig, descriptionLocale } from '../domain/style/StyleConfig.js'
import { renderWritingGuide } from '../domain/style/writingGuide.js'

export interface WritingStyleServiceDeps {
  pluginRegistry: PluginRegistry
  /** Absent where subedit cannot run, which leaves only braid's own checks. */
  checker?: StyleChecker
  source?: WorkspaceStyleSource
}

export interface PolishedOperations {
  readonly operations: readonly GraphOperation[]
  readonly issues: readonly ValidationIssue[]
}

/** One node a proposal writes, and where in the operations it sits. */
interface WrittenNode {
  readonly key: string
  readonly nodeId?: NodeId
  readonly nodeType?: NodeTypeId
  readonly name?: string
  readonly description?: string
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

  /** Apply the mechanical fixes to every description the operations write, and report what is left. */
  async polish(workspace: Workspace, snapshot: ModelSnapshot, operations: readonly GraphOperation[]): Promise<PolishedOperations> {
    const { fixed, issues } = await this.run(workspace, snapshot, operations, true)
    return { operations: fixed.size > 0 ? replaceDescriptions(operations, fixed) : operations, issues }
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

/** Every node the operations create or change a name or description of, keyed by its place in the operations. */
function writtenNodes(operations: readonly GraphOperation[], snapshot: ModelSnapshot): WrittenNode[] {
  // A node the same proposal adds can be updated by a later operation, so its type comes from the proposal too.
  const typeOf = new Map<NodeId, NodeTypeId>(snapshot.nodes.map(node => [node.id, node.type]))
  for (const operation of operations) {
    const payloads = operation.operation === 'addNode' ? [operation.payload] : operation.operation === 'addNodes' ? operation.payloads : []
    for (const payload of payloads) {
      if (payload.id)
        typeOf.set(payload.id, payload.type)
    }
  }
  const created = (key: string, payload: GraphNodeCreate): WrittenNode => ({
    key,
    ...(payload.id ? { nodeId: payload.id } : {}),
    nodeType: payload.type,
    name: payload.name,
    ...(payload.description !== undefined ? { description: payload.description } : {}),
  })
  const patched = (key: string, nodeId: NodeId, patch: GraphNodePatch): WrittenNode => {
    const nodeType = patch.type ?? typeOf.get(nodeId)
    return {
      key,
      nodeId,
      ...(nodeType ? { nodeType } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
    }
  }
  return operations.flatMap((operation, index): WrittenNode[] => {
    switch (operation.operation) {
      case 'addNode': return [created(`${index}`, operation.payload)]
      case 'addNodes': return operation.payloads.map((payload, item) => created(`${index}.${item}`, payload))
      case 'updateNode': return [patched(`${index}`, operation.nodeId, operation.patch)]
      case 'updateNodes': return operation.updates.map((update, item) => patched(`${index}.${item}`, update.nodeId, update.patch))
      default: return []
    }
  })
}

/**
 * The operations with the fixed descriptions in place.
 *
 * An operation with nothing fixed is returned as it was, so a caller can tell which ones changed by identity.
 */
function replaceDescriptions(operations: readonly GraphOperation[], fixed: ReadonlyMap<string, string>): GraphOperation[] {
  const text = (key: string, current: string | undefined): string | undefined => current === undefined ? current : (fixed.get(key) ?? current)
  const changed = (key: string, current: string | undefined): boolean => text(key, current) !== current
  return operations.map((operation, index): GraphOperation => {
    switch (operation.operation) {
      case 'addNode':
        return changed(`${index}`, operation.payload.description)
          ? { ...operation, payload: { ...operation.payload, description: text(`${index}`, operation.payload.description)! } }
          : operation
      case 'addNodes':
        return operation.payloads.some((payload, item) => changed(`${index}.${item}`, payload.description))
          ? { ...operation, payloads: operation.payloads.map((payload, item) => changed(`${index}.${item}`, payload.description) ? { ...payload, description: text(`${index}.${item}`, payload.description)! } : payload) }
          : operation
      case 'updateNode':
        return changed(`${index}`, operation.patch.description)
          ? { ...operation, patch: { ...operation.patch, description: text(`${index}`, operation.patch.description)! } }
          : operation
      case 'updateNodes':
        return operation.updates.some((update, item) => changed(`${index}.${item}`, update.patch.description))
          ? {
              ...operation,
              updates: operation.updates.map((update, item) => changed(`${index}.${item}`, update.patch.description)
                ? { ...update, patch: { ...update.patch, description: text(`${index}.${item}`, update.patch.description)! } }
                : update),
            }
          : operation
      default:
        return operation
    }
  })
}
