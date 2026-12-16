import type { GraphOperation, ModelSnapshot, ValidationCode, ValidationIssue, ValidationResult } from '@braidhq/schema'
import type { PluginRegistry } from '../domain/plugin/PluginRegistry.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import type { WritingStyleService } from './WritingStyleService.js'
import { Model } from '../domain/model/Model.js'
import { validateEvidence } from '../domain/validation/validateEvidence.js'
import { orphanEdgesIntroduced, validateOrphanEdges } from '../domain/validation/validateOrphanEdges.js'

export interface ModelValidationServiceDeps {
  pluginRegistry: PluginRegistry
  /** Adds the writing-style warnings on the descriptions a set of operations writes. */
  writingStyle?: WritingStyleService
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
   *
   * `style: false` leaves out the writing style, for a caller that reads only `ok`,
   * which style findings never change, and which should not wait on subedit for them.
   */
  async validateOperations(
    snapshot: ModelSnapshot,
    operations: readonly GraphOperation[],
    workspace: Workspace,
    options: { readonly style?: boolean } = {},
  ): Promise<ValidationResult> {
    const preview = previewOperations(snapshot, operations)
    if ('failure' in preview)
      return { ok: false, issues: [preview.failure] }
    const result = await this.validate(preview.next, workspace)
    if (!this.deps.writingStyle || options.style === false)
      return result
    // Style findings are warnings and notes, so they add to what a reviewer sees without changing `ok`.
    const style = await this.deps.writingStyle.review(workspace, snapshot, operations)
    return { ...result, issues: [...result.issues, ...style] }
  }

  /**
   * Whether the operations can be applied at all, without leaving an edge missing one of its ends.
   *
   * The structural floor beneath the content rules `validateOperations` adds,
   * for a change still being written, which may break content rules while it is incomplete but never the graph's shape.
   * An orphan the graph already held, left as it was, is not the operations' doing, so it does not refuse them.
   * `validateOperations` still finds it, so it is reported and blocks the submit like any other error the graph held.
   * Refusing it here would refuse every write to a workspace with one stray edge.
   */
  integrityIssues(snapshot: ModelSnapshot, operations: readonly GraphOperation[]): ValidationIssue[] {
    const preview = previewOperations(snapshot, operations)
    if ('failure' in preview)
      return [preview.failure]
    return [...orphanEdgesIntroduced(snapshot, preview.next)]
  }
}

/**
 * The graph the operations would leave, or the reason they cannot apply.
 *
 * A failed preview becomes a structural issue rather than an error, since a caller wants a single shape it can render.
 */
function previewOperations(snapshot: ModelSnapshot, operations: readonly GraphOperation[]): { next: ModelSnapshot } | { failure: ValidationIssue } {
  try {
    return { next: Model.preview(snapshot, operations) }
  }
  catch (error) {
    return {
      failure: {
        code: 'structural.preview-failed' as ValidationCode,
        severity: 'error',
        message: error instanceof Error ? error.message : String(error),
      },
    }
  }
}
