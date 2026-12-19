import { z } from 'zod'
import { AudienceId, OntologyId } from './common.js'
import { localizedText } from './locale.js'
import { SourceRole } from './source.js'

export const NodeTypeId = z.string().min(1).brand<'NodeTypeId'>().describe('One node type, named by the workspace ontology. Read the ontology rather than guessing one.')
export type NodeTypeId = z.infer<typeof NodeTypeId>

export const EdgeTypeId = z.string().min(1).brand<'EdgeTypeId'>().describe('One relationship type, named by the workspace ontology, which also fixes which node types it may join.')
export type EdgeTypeId = z.infer<typeof EdgeTypeId>

export const NodeStatus = z.enum(['draft', 'completed', 'unclear', 'deprecated']).describe(
  'How settled a node is. '
  + '`draft` is derived but unreviewed, '
  + '`unclear` carries an unresolved `error` drift, '
  + '`completed` was applied by a person and needs at least one source reference, '
  + 'and `deprecated` outlived its source and is kept for history rather than removed.',
)
export type NodeStatus = z.infer<typeof NodeStatus>

/** Layout hints so a document generator places nodes without ontology-specific code. */
export const NodeTypeRenderHint = z.object({
  container: z.boolean().optional(),
  expandedUnder: NodeTypeId.optional(),
  section: z.string().min(1).optional(),
})
export type NodeTypeRenderHint = z.infer<typeof NodeTypeRenderHint>

export const NodeTypeDescriptor = z.object({
  id: NodeTypeId,
  label: localizedText(z.string().min(1).max(40)),
  description: z.string().optional(),
  allowedStatuses: z.array(NodeStatus).optional(),
  color: z.string().optional(),
  defaultVisible: z.boolean().optional(),
  renderHint: NodeTypeRenderHint.optional(),
  // Nearly every unit touches a node of this type, so sharing one says nothing about how two units relate.
  ubiquitous: z.boolean().optional(),
})
export type NodeTypeDescriptor = z.infer<typeof NodeTypeDescriptor>

export const EdgeCardinality = z.enum(['1:1', '1:N', 'N:1', 'N:N'])
export type EdgeCardinality = z.infer<typeof EdgeCardinality>

/**
 * Which end of an edge relies on the other, so a change to the other end means re-checking it.
 * Absent, the edge carries no change between the units behind its ends.
 */
export const EdgeDependent = z.enum(['from', 'to'])
export type EdgeDependent = z.infer<typeof EdgeDependent>

export const EdgeTypeDescriptor = z.object({
  id: EdgeTypeId,
  label: localizedText(z.string().min(1).max(40)),
  description: z.string().optional(),
  fromTypes: z.array(NodeTypeId),
  toTypes: z.array(NodeTypeId),
  cardinality: EdgeCardinality.optional(),
  color: z.string().optional(),
  dependent: EdgeDependent.optional(),
})
export type EdgeTypeDescriptor = z.infer<typeof EdgeTypeDescriptor>

/**
 * A source role the ontology declares.
 * The framework reads the capabilities here, never the id, so a new ontology adds roles without any core edit.
 */
export const SourceRoleDescriptor = z.object({
  id: SourceRole,
  label: localizedText(z.string().min(1)),
  // Sources of this role must be present for the ontology to run.
  required: z.boolean().optional(),
  // Sources of this role enumerate into batch units, and their sync drives the Reactor.
  unitBearing: z.boolean().optional(),
  // Workspace subfolder these sources provision into.
  pathSegment: z.string().min(1).optional(),
})
export type SourceRoleDescriptor = z.infer<typeof SourceRoleDescriptor>

/**
 * How much of a reference this reader wants to see.
 *
 * A rendering depth rather than a vocabulary, which is why it is a closed set while the audience id beside it is not.
 * `summary` names the source and its section, and `full` adds the line range and the excerpt.
 */
export const EvidenceDetail = z.enum(['summary', 'full'])
export type EvidenceDetail = z.infer<typeof EvidenceDetail>

/**
 * One reader an answer is split for, declared by the ontology.
 *
 * Declaring none is the honest default for a product whose readers do not split,
 * and Studio then shows no audience switch at all.
 * What belongs in each half is an editorial decision,
 * so it lives in `description` where the skill reads it, rather than in any check the framework can make.
 */
export const AudienceDescriptor = z.object({
  id: AudienceId,
  label: localizedText(z.string().min(1).max(40)),
  // Read by a skill when it decides what this reader needs.
  description: z.string().max(400).optional(),
  evidenceDetail: EvidenceDetail.default('full'),
  // The one a reader lands on. Falls to the first declared when unset.
  default: z.boolean().optional(),
})
export type AudienceDescriptor = z.infer<typeof AudienceDescriptor>

/** Ontology-endpoint response. Descriptor order matters, so Studio keeps the author's order. */
export const OntologyResponse = z.object({
  ontologyId: OntologyId,
  nodeTypes: z.array(NodeTypeDescriptor),
  edgeTypes: z.array(EdgeTypeDescriptor),
  sourceRoles: z.array(SourceRoleDescriptor),
  // Empty when this ontology's readers do not split.
  audiences: z.array(AudienceDescriptor).default([]),
})
export type OntologyResponse = z.infer<typeof OntologyResponse>

/** Catalog of every registered ontology, for pre-workspace flows like the wizard. */
export const OntologyListResponse = z.object({
  ontologies: z.array(OntologyResponse),
})
export type OntologyListResponse = z.infer<typeof OntologyListResponse>
