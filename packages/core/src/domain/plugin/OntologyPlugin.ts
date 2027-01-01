import type { AudienceDescriptor, BatchUnit, EdgeTypeId, LocalizedText, ModelSnapshot, NodeStatus, NodeTypeId, OntologyId, ProposalId, SkillId, SourceRole, ValidationIssue } from '@braidhq/schema'
import type { DescriptionTemplate } from '../style/DescriptionTemplate.js'
import type { Plugin } from './Plugin.js'

/**
 * A source role the ontology declares.
 * The framework branches on the capabilities here, never on the id, so a new ontology adds roles with no core edit.
 */
export interface SourceRoleDescriptor {
  readonly id: SourceRole
  readonly label: LocalizedText
  /** Sources of this role must be present for the ontology to run. */
  readonly required?: boolean
  /** Sources of this role enumerate into batch units, and their sync drives the Reactor. */
  readonly unitBearing?: boolean
  /** Workspace subfolder these sources provision into. */
  readonly pathSegment?: string
}

export interface NodeTypeDescriptor {
  readonly id: NodeTypeId
  readonly label: LocalizedText
  readonly description?: string
  readonly allowedStatuses?: readonly NodeStatus[]
  /**
   * Optional UI accent colour,
   * any CSS colour string the browser accepts, for example `oklch(...)`, `#7c3aed`, or `rgb(...)`.
   * Studio uses it for node-card type badges and edge strokes.
   * If omitted, Studio falls back to a deterministic hash-of-id colour,
   * so an ontology without authored colours still renders distinct types.
   */
  readonly color?: string
  /**
   * Whether this type is shown by default when the user first opens the graph.
   * When any descriptor sets this, Studio initialises the type filter, to only those types,
   * typically the high-level structural types, like boundedContext / aggregate.
   * The user can clear the filter to reveal the rest.
   * If no descriptor sets it, all types show.
   */
  readonly defaultVisible?: boolean
  /**
   * Hints for ontology-agnostic renderers, such as the document generator,
   * to lay out nodes in a document tree without hard-coding vocabulary.
   * `container: true` marks a type as a top-level grouping, one file per node.
   * `expandedUnder` names the type whose nodes act as parents in the tree,
   * children of nodes of that type appear nested under them.
   * `section` is the human-facing heading the renderer uses for flat lists.
   * All fields are optional, a descriptor with no hint renders as a leaf.
   */
  readonly renderHint?: {
    readonly container?: boolean
    readonly expandedUnder?: NodeTypeId
    readonly section?: string
  }
  /**
   * The sections a description of this type holds, which the writing-style check enforces at warning level.
   * A workspace replaces it under `[templates.<type id>]` in its own `subedit.toml`.
   * Absent, the description's form is left free.
   */
  readonly descriptionTemplate?: DescriptionTemplate
  /**
   * Whether nearly every unit touches a node of this type, as a role many documents name does.
   * Two units sharing such a node are not related by it, so the unit network leaves these out.
   */
  readonly ubiquitous?: boolean
}

export interface EdgeTypeDescriptor {
  readonly id: EdgeTypeId
  readonly label?: LocalizedText
  /**
   * Short prose explaining what this edge means and when to emit it.
   * Surfaced to LLMs through the `/ontology` API, and to reviewers through the Studio palette / legend tooltip.
   * Same role as `NodeTypeDescriptor.description`.
   */
  readonly description?: string
  readonly fromTypes: readonly NodeTypeId[]
  readonly toTypes: readonly NodeTypeId[]
  readonly cardinality?: '1:1' | '1:N' | 'N:1' | 'N:N'
  /** Optional UI accent colour. Same semantics as `NodeTypeDescriptor.color`. */
  readonly color?: string
  /**
   * Which end relies on the other, so a change to the other end means re-checking it.
   * `from` reads "from depends on to", and `to` reads "to reacts to from".
   * The unit network draws these as arrows between the units behind each end.
   * Absent, as on a containment edge, the edge carries no change between units.
   */
  readonly dependent?: 'from' | 'to'
}

/**
 * Validator bundled with an ontology.
 * The ontology brings its own enforcement, type checks, structural rules, and future ontology-specific invariants,
 * instead of separate plugins that cross-reference the ontology at runtime.
 *
 * `defineOntologyPlugin()` auto-binds the two generic engines, `OntologyTypeValidator` and `StructuralValidator`.
 * Ontology authors pass `extraValidators` for anything beyond declarative checks.
 */
export interface OntologyValidator {
  validate: (snapshot: ModelSnapshot) => Promise<readonly ValidationIssue[]>
}

/** Skill dispatched against one intent unit, plus its UI label and arg builder. */
export interface OntologyPerUnitBinding {
  readonly skillId: SkillId
  /** UI badge text per unit row. Falls back to `skillId` when omitted. */
  readonly label?: string
  /** Defaults to `unit.scopeHint ?? unit.name`. */
  readonly argsFor?: (unit: BatchUnit) => string
}

/** Cross-unit hook fired between unit runs. Omit for a pure per-unit batch. */
export interface OntologyCheckpointBinding {
  readonly skillId: SkillId
  /** UI badge text per checkpoint row. Falls back to `skillId` when omitted. */
  readonly label?: string
  /** Fire after every N successful per-unit runs. */
  readonly chunkSize: number
  /** Run an extra checkpoint at the end of the loop even when units divide evenly. */
  readonly runAtEnd: boolean
  /** Env vars the checkpoint skill reads (e.g. DDD's `BRAID_CHANGED_UNITS`). */
  readonly extraEnv?: (units: readonly BatchUnit[]) => Record<string, string>
}

/** Discovery skill that produces a unit list when the workspace has no intent source. */
export interface OntologyDeriveUnitsBinding {
  readonly skillId: SkillId
}

/**
 * Ontology's contract with framework-level batch / reactor processes.
 * Framework owns "what to dispatch and when", ontology owns skill IDs and env contracts.
 * Optional fields let an ontology opt out of phases.
 */
export interface OntologyBatchBinding {
  readonly perUnit: OntologyPerUnitBinding
  readonly checkpoint?: OntologyCheckpointBinding
  readonly deriveUnits?: OntologyDeriveUnitsBinding
}

/**
 * The skill that writes a pending proposal's conflicting prose fields into one.
 *
 * The framework finds the conflicts and lets a person pick a side.
 * Writing two descriptions into one follows the ontology's own rules for a description,
 * so only the ontology can name who does it.
 */
export interface OntologyMergeSuggestionBinding {
  readonly skillId: SkillId
  /** The arguments that point the skill at one proposal. */
  readonly argsFor: (proposalId: ProposalId) => string
}

export interface OntologyPlugin extends Plugin {
  readonly type: 'ontology'
  readonly ontologyId: OntologyId
  readonly nodeTypes: readonly NodeTypeDescriptor[]
  readonly edgeTypes: readonly EdgeTypeDescriptor[]
  /**
   * Validators that run against the model, whenever the workspace is configured to use this ontology.
   * Populated by `defineOntologyPlugin()`.
   */
  readonly validators: readonly OntologyValidator[]
  /**
   * Wiring for batch / reactor orchestration.
   * Required for any ontology that wants to participate in batches.
   * Framework refuses to start a batch if this is absent on the ontology.
   */
  readonly batch?: OntologyBatchBinding
  /** Who writes a conflicting field's two versions into one. Absent, a person only picks a side. */
  readonly mergeSuggestion?: OntologyMergeSuggestionBinding
  /**
   * The source roles this ontology declares, with their capabilities.
   * The scaffold endpoint rejects a manifest missing a `required` role, so the wizard can prompt for it.
   * `unitBearing` roles drive batch unit production and the Reactor.
   * Core reads capabilities, not ids.
   */
  readonly sourceRoles: readonly SourceRoleDescriptor[]
  /**
   * Readers this ontology splits an answer for, in the order Studio shows them.
   *
   * Empty, and absent, both mean a product whose readers do not split, which is the honest default.
   * What belongs in each half is this ontology's own editorial call,
   * so it travels in the descriptor rather than in any framework rule.
   */
  readonly audiences?: readonly AudienceDescriptor[]
}

/** The ids of roles whose sources enumerate into batch units and drive the Reactor. */
export function unitBearingRoleIds(ontology: OntologyPlugin): readonly SourceRole[] {
  return ontology.sourceRoles.filter(role => role.unitBearing).map(role => role.id)
}
