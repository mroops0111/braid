import { z } from 'zod'
import {
  ClarificationId,
  CommitSha,
  EdgeId,
  ExternalReference,
  NodeId,
  ProposalId,
  SkillId,
  SkillRunId,
  SourceReference,
  Timestamp,
  UserId,
  WorkspaceId,
} from './common.js'
import { ValidationIssue } from './graph-validation.js'
import { HandoffFilter, HandoffOwner } from './handoff.js'
import {
  GraphEdgeCreate,
  GraphEdgePatch,
  GraphEdgeUpdate,
  GraphNodeCreate,
  GraphNodePatch,
  GraphNodeUpdate,
} from './model.js'
import { SourceUnit } from './source-unit.js'

// Only the hard contract here. Authoring rules (length, tone, language) live in the skill layer.
const proposalRationale = z.string().min(1).max(1500).describe('One paragraph of plain text saying what changed and why, for the person who decides.')

// The singular arms, named so a draft's changes and a proposal's operations share one component each.
const addNodeOperation = z.object({
  operation: z.literal('addNode').describe('Add one node, for something the graph does not hold yet.'),
  payload: GraphNodeCreate,
}).openapi('AddNodeOperation')

const removeNodeOperation = z.object({
  operation: z.literal('removeNode').describe('Remove one node. A node that was ever `completed` is deprecated by an update instead, so its history survives.'),
  nodeId: NodeId.describe('The node to remove, with every edge that touches it.'),
}).openapi('RemoveNodeOperation')

const updateNodeOperation = z.object({
  operation: z.literal('updateNode').describe('Change one node. The id sits beside the patch here, since there is only one of each.'),
  nodeId: NodeId.describe('The node to change.'),
  patch: GraphNodePatch,
}).openapi('UpdateNodeOperation')

const addEdgeOperation = z.object({
  operation: z.literal('addEdge').describe('Add one relationship between two nodes.'),
  payload: GraphEdgeCreate,
}).openapi('AddEdgeOperation')

const removeEdgeOperation = z.object({
  operation: z.literal('removeEdge').describe('Remove one relationship, leaving both nodes in place.'),
  edgeId: EdgeId.describe('The edge to remove. Its endpoints stay.'),
}).openapi('RemoveEdgeOperation')

const updateEdgeOperation = z.object({
  operation: z.literal('updateEdge').describe('Change one relationship. The id sits beside the patch here, since there is only one of each.'),
  edgeId: EdgeId.describe('The edge to change.'),
  patch: GraphEdgePatch,
}).openapi('UpdateEdgeOperation')

/**
 * The twelve changes a proposal can carry, each registered on its own.
 *
 * A component per arm rather than one inlined union,
 * because the gateway expands every `$ref` into the tool schema a model reads,
 * and an arm named once is an arm described once.
 * Singular and plural stay separate arms rather than one taking an array,
 * so a caller changing one thing cannot accidentally write a list.
 *
 * What each arm is for sits on its `operation` literal rather than on the arm.
 * The gateway builds one model per variant from the variant's fields alone,
 * so an object's own description is the one part of it a model never sees.
 */
export const GraphOperation = z.discriminatedUnion('operation', [
  addNodeOperation,

  z.object({
    operation: z.literal('addNodes').describe('Add several nodes at once, which is `addNode` in bulk.'),
    payloads: z.array(GraphNodeCreate).describe('The nodes to add, in the order a reader should meet them.'),
  }).openapi('AddNodesOperation'),

  removeNodeOperation,

  z.object({
    operation: z.literal('removeNodes').describe('Remove several nodes at once, on the same terms as `removeNode`.'),
    nodeIds: z.array(NodeId).describe('The nodes to remove, with every edge that touches them.'),
  }).openapi('RemoveNodesOperation'),

  updateNodeOperation,

  z.object({
    operation: z.literal('updateNodes').describe('Change several nodes, each differently. Every entry carries its own id, so there is none beside this operation.'),
    updates: z.array(GraphNodeUpdate).describe('One entry per node, each pairing its own id with its own patch.'),
  }).openapi('UpdateNodesOperation'),

  addEdgeOperation,

  z.object({
    operation: z.literal('addEdges').describe('Add several relationships at once, which is `addEdge` in bulk.'),
    payloads: z.array(GraphEdgeCreate).describe('The edges to add.'),
  }).openapi('AddEdgesOperation'),

  removeEdgeOperation,

  z.object({
    operation: z.literal('removeEdges').describe('Remove several relationships at once, leaving their nodes in place.'),
    edgeIds: z.array(EdgeId).describe('The edges to remove. Their endpoints stay.'),
  }).openapi('RemoveEdgesOperation'),

  updateEdgeOperation,

  z.object({
    operation: z.literal('updateEdges').describe('Change several relationships, each differently. Every entry carries its own id, so there is none beside this operation.'),
    updates: z.array(GraphEdgeUpdate).describe('One entry per edge, each pairing its own id with its own patch.'),
  }).openapi('UpdateEdgesOperation'),
]).describe('One change to the graph. `operation` says which kind, and the rest of the fields belong to that kind.').openapi('GraphOperation')
export type GraphOperation = z.infer<typeof GraphOperation>

export const ProposalStatus = z.enum(['pending', 'applied', 'rejected', 'superseded']).describe('Where the proposal stands. `pending` is waiting on a person, `applied` and `rejected` are what they decided, and `superseded` means a newer proposal from the same document replaced it before anyone decided, which happens only for a skill that declares it restates a document.')
export type ProposalStatus = z.infer<typeof ProposalStatus>

export const ProposalChangeKey = z.string().regex(/^(?:node|edge):.+$/).describe('Which change, as `node:<node id>` or `edge:<edge id>`, the id of the node or edge it targets.')
export type ProposalChangeKey = z.infer<typeof ProposalChangeKey>

/**
 * A part of one node or edge that a proposal and the graph can disagree on.
 *
 * `presence` is whether the target exists at all, for a change to something removed since, or a removal of something changed since.
 */
export const ProposalConflictField = z.enum(['presence', 'type', 'name', 'description', 'status', 'fromNodeId', 'toNodeId']).describe('What the proposal and the graph disagree on. `presence` is whether the node or edge exists at all, and the rest are its fields.')
export type ProposalConflictField = z.infer<typeof ProposalConflictField>

/** The fields a merge suggestion can write, the ones that are prose rather than a choice. */
export const ProposalSuggestibleField = ProposalConflictField.extract(['name', 'description']).describe('A field whose two versions can be written into one, rather than only picked between.')
export type ProposalSuggestibleField = z.infer<typeof ProposalSuggestibleField>

const conflictValue = (side: string): z.ZodNullable<z.ZodString> => z.string().nullable().describe(`The value ${side}. For \`presence\`, the target's name when it exists and null when it does not. For a field, null when it is unset.`)

export const ProposalConflict = z.object({
  key: ProposalChangeKey,
  field: ProposalConflictField,
  current: conflictValue('the graph holds now'),
  proposed: conflictValue('the proposal would write'),
}).describe('One field the graph changed since the proposal was written, in a way the proposal also changes, so a person picks which stands.').openapi('ProposalConflict')
export type ProposalConflict = z.infer<typeof ProposalConflict>

export const ProposalConflictEvidence = z.object({
  key: ProposalChangeKey,
  current: z.array(SourceReference).describe('The passages behind what the graph holds for this node or edge.'),
  proposed: z.array(SourceReference).describe('The passages behind what the proposal writes for it.'),
}).describe('The evidence on each side of a node or edge in conflict, so the two versions can be weighed without reading the whole proposal.').openapi('ProposalConflictEvidence')
export type ProposalConflictEvidence = z.infer<typeof ProposalConflictEvidence>

export const ProposalConflictChoice = z.enum(['current', 'proposed', 'suggested']).describe('Which value settles a conflict. `current` keeps what the graph holds, `proposed` takes the proposal\'s, and `suggested` takes the merge suggestion written for it.')
export type ProposalConflictChoice = z.infer<typeof ProposalConflictChoice>

export const ProposalConflictResolution = z.object({
  key: ProposalChangeKey,
  field: ProposalConflictField,
  take: ProposalConflictChoice,
}).describe('How one conflict is settled. One that no longer conflicts when the proposal is applied is ignored.').openapi('ProposalConflictResolution')
export type ProposalConflictResolution = z.infer<typeof ProposalConflictResolution>

export const ProposalMergeSuggestion = z.object({
  key: ProposalChangeKey,
  field: ProposalSuggestibleField,
  value: z.string().min(1).describe('The two versions written as one, in the form the field takes.'),
  skillRunId: SkillRunId.optional().describe('The run that wrote it, taken from its credential.'),
  suggestedAt: Timestamp,
}).describe('One conflicting field with its two versions written into one, for a person to take or leave.').openapi('ProposalMergeSuggestion')
export type ProposalMergeSuggestion = z.infer<typeof ProposalMergeSuggestion>

export const Proposal = HandoffOwner.extend({
  id: ProposalId,
  workspaceId: WorkspaceId,
  status: ProposalStatus,
  operations: z.array(GraphOperation).describe('The changes this proposal makes, applied together or not at all.'),
  generatedBy: SkillId,
  generatedAt: Timestamp.describe('When the run filed this.'),
  rationale: proposalRationale,
  reviewedBy: UserId.optional().describe('Who applied or rejected this. Absent until someone does.'),
  reviewedAt: Timestamp.optional().describe('When it was applied or rejected. Absent until someone does.'),
  supersededBy: ProposalId.optional().describe('The newer proposal that replaced this one, when it is `superseded`.'),
  externalReferences: z.array(ExternalReference).optional(),
  clarificationId: ClarificationId.optional().describe('The clarification this resolves, when any. Applying the proposal closes that question.'),
  /**
   * The run that produced this, when a skill did.
   * Absent on a human-authored proposal.
   * It is what lets a batch tell its own output from anything else, created while it was running,
   * and what links a proposal back to the conversation that reasoned about it.
   */
  skillRunId: SkillRunId.optional(),
  /**
   * The source units this was derived from, each at the version that was read.
   *
   * Stamped by the server from the run's own scope, never reported by the agent,
   * because which document a run was pointed at, and what it hashed to, are both facts the server already holds.
   *
   * Applying a proposal is what moves a unit into the model, so this is what makes coverage answerable.
   * Reading a unit is not incorporating it, and without this a rejected proposal would leave the unit looking current,
   * while the model reflected none of it.
   */
  sourceUnits: z.array(SourceUnit).optional(),
  baseCommit: CommitSha.optional().describe('The workspace commit whose graph this was written against, or, once applied, the one it landed on. Absent on a proposal filed before it was recorded, which is then merged as if written against the graph as it stands.'),
  mergeSuggestions: z.array(ProposalMergeSuggestion).optional().describe('Conflicting fields written into one by a run, at most one per field, the newest kept.'),
}).describe('A set of graph changes waiting on a person to apply or reject.').openapi('Proposal')
export type Proposal = z.infer<typeof Proposal>

const changeCount = (kind: string): z.ZodNumber => z.number().int().nonnegative().describe(`How many ${kind}.`)

/** How many nodes and edges a proposal touches, by kind of change. A bulk operation counts once per entry. */
export const ProposalChangeCounts = z.object({
  addNode: changeCount('nodes it adds'),
  updateNode: changeCount('nodes it changes'),
  removeNode: changeCount('nodes it removes'),
  addEdge: changeCount('edges it adds'),
  updateEdge: changeCount('edges it changes'),
  removeEdge: changeCount('edges it removes'),
}).describe('How many nodes and edges the proposal touches, by kind of change.').openapi('ProposalChangeCounts')
export type ProposalChangeCounts = z.infer<typeof ProposalChangeCounts>

/**
 * A proposal as a list shows it, saying what it is and how big without its operations.
 *
 * Operations carry every description and piece of evidence,
 * so a list of whole proposals outgrows what a run reads from one call.
 */
export const ProposalSummary = Proposal.omit({ operations: true, mergeSuggestions: true }).extend({
  changeCounts: ProposalChangeCounts,
}).describe('A proposal without its operations, counted by kind of change instead. Fetch the proposal by id to read its operations.').openapi('ProposalSummary')
export type ProposalSummary = z.infer<typeof ProposalSummary>

/**
 * Everything a proposal is filed with, as the service that stores it takes it.
 *
 * No route takes this whole. A caller writes a draft, whose fields are picked from here, and submits it.
 */
export const ProposalCreate = z.object({
  workspaceId: WorkspaceId,
  operations: z.array(GraphOperation).describe('The changes to make, applied together or not at all.'),
  generatedBy: SkillId.optional().describe('Which skill produced this. A run is known by the credential it calls with and leaves it unset. A caller with no run must send it.'),
  rationale: proposalRationale,
  externalReferences: z.array(ExternalReference).optional().describe('Links out to the work this came from, such as the ticket that asked for it.'),
  clarificationId: ClarificationId.optional().describe('The clarification this proposal resolves, when it resolves one. Sending it closes that question once a person applies this, and leaving it out leaves the question open for somebody to answer twice.'),
  skillRunId: SkillRunId.optional().describe('The run that produced this, taken from its credential.'),
}).describe('A set of graph changes to file for review.').openapi('ProposalCreate')
export type ProposalCreate = z.infer<typeof ProposalCreate>

export const ProposalFilter = HandoffFilter.extend({
  statuses: z.array(ProposalStatus).optional().describe('Keep only proposals at these statuses. Absent keeps every status.'),
  generatedBy: z.array(SkillId).optional().describe('Keep only proposals these skills filed.'),
})
export type ProposalFilter = z.infer<typeof ProposalFilter>

/**
 * One change a draft holds, for one node or one edge.
 *
 * Only the singular arms, since a draft keys each change by the node or edge it targets,
 * and a bulk arm would put several targets under one key.
 */
export const ProposalChange = z.discriminatedUnion('operation', [
  // Built flat from the arm's parts rather than extending the registered arm, so the spec states `id` once, as required.
  z.object({
    operation: addNodeOperation.shape.operation,
    payload: GraphNodeCreate.omit({ id: true }).extend({
      id: NodeId.describe('Id of the new node. Later changes and drops in the draft name it by this, and putting the same id again replaces it.'),
    }).describe('A node to add to the graph.'),
  }).openapi('AddNodeChange'),
  updateNodeOperation,
  removeNodeOperation,
  z.object({
    operation: addEdgeOperation.shape.operation,
    payload: GraphEdgeCreate.omit({ id: true }).extend({
      id: EdgeId.describe('Id of the new edge. Later changes and drops in the draft name it by this, and putting the same id again replaces it.'),
    }).describe('An edge to add to the graph.'),
  }).openapi('AddEdgeChange'),
  updateEdgeOperation,
  removeEdgeOperation,
]).describe('One change to one node or one edge. `operation` says which kind, and the rest of the fields belong to that kind.').openapi('ProposalChange')
export type ProposalChange = z.infer<typeof ProposalChange>

export const ProposalDraftCreate = ProposalCreate.pick({
  rationale: true,
  externalReferences: true,
  clarificationId: true,
  generatedBy: true,
}).describe('The proposal-level fields of a new draft. Its changes are put afterwards.').openapi('ProposalDraftCreate')
export type ProposalDraftCreate = z.infer<typeof ProposalDraftCreate>

export const ProposalDraftPatch = ProposalDraftCreate.omit({ generatedBy: true }).partial().describe('The proposal-level fields to change, and only those. Anything left out keeps its current value.').openapi('ProposalDraftPatch')
export type ProposalDraftPatch = z.infer<typeof ProposalDraftPatch>

export const ProposalDraftChanges = z.object({
  changes: z.array(ProposalChange).min(1).describe([
    'The changes to put, at most one per node or edge in one call.',
    'An update to a node or edge the draft already adds or updates is merged into that change, and one the draft removes is refused.',
    'Any other change replaces the one held for the same node or edge.',
    'A bulk operation is sent as its singular changes.',
  ].join(' ')),
}).describe('Changes to put into a draft.').openapi('ProposalDraftChanges')
export type ProposalDraftChanges = z.infer<typeof ProposalDraftChanges>

export const ProposalDraftDrop = z.object({
  keys: z.array(ProposalChangeKey).min(1).describe('The changes to take out. Taken out together or not at all, so a node and the edges that need it leave in one call.'),
}).describe('Changes to take out of a draft.').openapi('ProposalDraftDrop')
export type ProposalDraftDrop = z.infer<typeof ProposalDraftDrop>

export const ProposalDraftWrite = z.object({
  id: ProposalId,
  keys: z.array(ProposalChangeKey).describe('The keys this call put or dropped, in the order they were sent.'),
  changeCount: z.number().int().nonnegative().describe('How many changes the draft holds now.'),
  issues: z.array(ValidationIssue).describe('What validation finds on the changes this call touched, plus anything it newly caused elsewhere in the draft. A write to an empty draft also returns every error the graph already held, since those block submitting too. Errors are kept in the draft and block submitting until fixed. Warnings do not. A `style.fixed` note says the draft stores that node\'s description with its spacing or punctuation fixed, so get the draft to read the text it holds.'),
}).describe('What a write to a draft left it holding.').openapi('ProposalDraftWrite')
export type ProposalDraftWrite = z.infer<typeof ProposalDraftWrite>

export const ProposalDraft = ProposalDraftCreate.extend({
  id: ProposalId.describe('The draft\'s id, which the proposal keeps once submitted.'),
  workspaceId: WorkspaceId,
  changes: z.array(z.object({
    key: ProposalChangeKey,
    change: ProposalChange,
  })).describe('Every change the draft holds, with its key.'),
}).describe('A proposal still being written. Nobody reviews it until it is submitted.').openapi('ProposalDraft')
export type ProposalDraft = z.infer<typeof ProposalDraft>

export const ProposalMergeOutcome = z.enum(['clean', 'merged', 'converged', 'conflict']).describe('How one change meets the graph as it stands. `clean` applies as written, `merged` was folded into what the graph already holds, `converged` is already true and is dropped, and `conflict` needs a person to pick.')
export type ProposalMergeOutcome = z.infer<typeof ProposalMergeOutcome>

export const ProposalMerge = z.object({
  baseCommit: CommitSha.optional().describe('The commit the proposal was written against. Absent when it was filed before that was recorded.'),
  headCommit: CommitSha.optional().describe('The commit whose graph it was merged onto, the latest. Absent before the workspace has any history.'),
  operations: z.array(GraphOperation).describe('What applying would write now, with each unsettled conflict keeping the graph\'s value.'),
  outcomes: z.array(z.object({
    key: ProposalChangeKey,
    outcome: ProposalMergeOutcome,
  })).describe('How each change the proposal holds meets the graph, one per node or edge.'),
  conflicts: z.array(ProposalConflict).describe('What a person must pick before the proposal applies. Empty when it applies as merged.'),
  evidence: z.array(ProposalConflictEvidence).describe('Each node or edge in conflict with the passages behind both sides.'),
  suggestions: z.array(ProposalMergeSuggestion).describe('Conflicting fields a run has written into one.'),
  suggestionSkillId: SkillId.optional().describe('The skill the workspace\'s ontology names for writing merge suggestions. Absent when it names none, and then a person only picks a side.'),
  suggesting: z.boolean().describe('Whether a run of that skill is writing suggestions for this proposal now.'),
}).describe('A proposal merged onto the graph as it stands, with what still needs a person.').openapi('ProposalMerge')
export type ProposalMerge = z.infer<typeof ProposalMerge>
