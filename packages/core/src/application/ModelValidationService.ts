import type { GraphNode, GraphOperation, ModelSnapshot, ValidationCode, ValidationIssue, ValidationResult } from '@braidhq/schema'
import type { PluginRegistry } from '../domain/plugin/PluginRegistry.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import { Model } from '../domain/model/Model.js'
import { validateEvidence } from '../domain/validation/validateEvidence.js'
import { validateOrphanEdges } from '../domain/validation/validateOrphanEdges.js'
import { validateWritingStyle } from '../domain/validation/validateWritingStyle.js'

export interface ModelValidationServiceDeps {
  pluginRegistry: PluginRegistry
}

/**
 * Orchestrates two layers of validation against a `ModelSnapshot`.
 *
 *  1. **Framework invariants** (`validateEvidence`, `validateOrphanEdges`),
 *     hard-coded here because they are structural to Braid's HITL trust model.
 *     Every node has evidence, every edge has endpoints. Not user-replaceable.
 *
 *  2. **Active ontology's validators**.
 *     Each `OntologyPlugin` ships its own `validators[]`,
 *     the type and structural engines auto-bound by `defineOntologyPlugin()`,
 *     plus any the ontology author adds.
 *     Looked up by `workspace.productManifest.ontologyId` at validate-time,
 *     so switching a workspace's ontology immediately changes which rules apply.
 *
 * Proposals also get a third layer, the workspace's writing style, run in `validateOperations` over the nodes the proposal writes.
 *
 * There is no separate `Validator` plugin axis.
 * If user code needs cross-cutting rules in the future,
 * it adds them as a domain service that `HITLService` calls around this one, not as a plugin.
 */
export class ModelValidationService {
  constructor(private readonly deps: ModelValidationServiceDeps) {}

  async validate(snapshot: ModelSnapshot, workspace: Workspace): Promise<ValidationResult> {
    const issues: ValidationIssue[] = []
    issues.push(...validateEvidence(snapshot))
    issues.push(...validateOrphanEdges(snapshot))

    const ontology = this.deps.pluginRegistry.findOntology(workspace.productManifest.ontologyId)
    if (ontology) {
      for (const validator of ontology.validators) {
        issues.push(...await validator.validate(snapshot))
      }
    }

    return { ok: issues.every(issue => issue.severity !== 'error'), issues }
  }

  /**
   * Pre-apply check used by `GET /proposals/:id/validate`.
   * Runs the ops through `Model.preview` to get the projected next snapshot, then delegates to `validate`.
   * If preview itself rejects, e.g. removeNode of a non-existent node,
   * we convert that into a structural validation issue, rather than letting the route 404.
   * The UI needs a single shape it can render, and a structural mismatch is what the user wants to see anyway.
   */
  async validateOperations(
    snapshot: ModelSnapshot,
    operations: readonly GraphOperation[],
    workspace: Workspace,
  ): Promise<ValidationResult> {
    let next: ModelSnapshot
    try {
      next = Model.preview(snapshot, operations)
    }
    catch (error) {
      return {
        ok: false,
        issues: [{
          code: 'structural.preview-failed' as ValidationCode,
          severity: 'error',
          message: error instanceof Error ? error.message : String(error),
        }],
      }
    }
    const result = await this.validate(next, workspace)
    const style = validateWritingStyle(writtenNodes(snapshot, next), workspace.productManifest.writingStyle)
    const issues = [...result.issues, ...style]
    return { ok: issues.every(issue => issue.severity !== 'error'), issues }
  }
}

/**
 * The nodes whose text a proposal adds or changes, found by comparing snapshots rather than reading operations,
 * so a new node whose id the server derived is found the same way as an update.
 */
function writtenNodes(before: ModelSnapshot, after: ModelSnapshot): readonly GraphNode[] {
  const previous = new Map(before.nodes.map(node => [node.id, node]))
  return after.nodes.filter((node) => {
    const old = previous.get(node.id)
    return !old || old.name !== node.name || old.description !== node.description
  })
}
