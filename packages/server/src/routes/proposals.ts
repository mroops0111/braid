import type { HITLService, MergeSuggestionService, ModelRepository, ModelValidationService, Proposal as ProposalEntity, ProposalRepository, SkillRegistry, WorkspaceService } from '@braidhq/core'
import type { Context } from 'hono'
import { handoffVisibleTo, NotFoundError, paginate } from '@braidhq/core'
import { pageOf, Proposal, ProposalChangeKey, ProposalConflictResolution, ProposalId, ProposalMerge, ProposalStatus, ProposalSuggestibleField, ProposalSummary, SkillRunId, UserId, ValidationResult } from '@braidhq/schema'
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { extractBearerToken, getSkillRunId, getUserId } from '../middleware/auth.js'
import { getViewerContext, requirePermission, requireRunOrPermission } from '../middleware/workspaceAccess.js'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { handoffViewerId, seesEveryone } from './_handoffViewer.js'
import { ForbiddenResponse, forRuns, NotFoundResponse, PageQuery, ProblemJsonResponseContent, queryFlag, ValidationFailureResponse, WorkspaceIdParam } from './_shared.js'
import { assertEntityInWorkspace } from './helpers.js'

const ListQuery = PageQuery.extend({
  status: z.union([ProposalStatus, z.array(ProposalStatus)]).optional().openapi({ description: 'Filter by proposal status. Pass one or many.' }),
  skillRunId: SkillRunId.optional().openapi({ description: 'Keep only what this run filed.' }),
  showAll: queryFlag({ description: 'Requires workspace.manage. Drops the personal filter, so every member\'s proposals are visible.' }),
})

// Body `userId` is a back-compat shim.
// It serves API consumers still on neither the `X-Braid-User` header, nor the Bearer-token flow.
// When present it overrides the middleware-derived id.
// When omitted the handler falls back to `getUserId(c)`.
// Studio sends it via header only.
// The path will be removed once the deprecation window closes.
const ApplyBody = z.object({
  userId: UserId.optional(),
  resolutions: z.array(ProposalConflictResolution).optional().describe('How each conflict the merge reports is settled. Apply is refused while one is left unsettled.'),
}).openapi('ProposalApplyBody')

const MergeSuggestionsBody = z.object({
  suggestions: z.array(z.object({
    key: ProposalChangeKey,
    field: ProposalSuggestibleField,
    value: z.string().min(1).describe('The two versions written as one, in the form the field takes, following the ontology\'s rules for it.'),
  })).min(1).describe('One per conflicting field written into one. Each replaces any suggestion held for the same field.'),
}).openapi('ProposalMergeSuggestionsBody')

const MergeSuggestionStarted = z.object({
  runId: SkillRunId,
}).describe('The run writing the suggestions.').openapi('ProposalMergeSuggestionStarted')

const ConflictResponse = {
  description: 'The proposal is not pending, or conflicts with the graph on a field no resolution settles. The message names which.',
  content: ProblemJsonResponseContent,
}

const RejectBody = z.object({
  reason: z.string().min(1),
  userId: UserId.optional(),
}).openapi('ProposalRejectBody')

const ProposalIdParam = WorkspaceIdParam.extend({
  proposalId: ProposalId.openapi({ param: { name: 'proposalId', in: 'path' } }),
})

const ProposalListResponse = pageOf(ProposalSummary, 'ProposalListResponse')

export interface ProposalsRouterDeps {
  hitlService: HITLService
  proposalRepository: ProposalRepository
  modelRepository: ModelRepository
  modelValidationService: ModelValidationService
  workspaceService: WorkspaceService
  mergeSuggestionService: MergeSuggestionService
  /** Reads the merge skill's manifest, which the permission to start it is checked against. Absent, no gate applies, as in tests. */
  skillRegistry?: SkillRegistry
}

const listProposalsRoute = createRoute({
  method: 'get',
  path: '/',
  operationId: 'listProposals',
  summary: 'List proposals for a workspace, newest first, optionally filtered by status.',
  description: 'Each proposal comes as a summary, counted by kind of change. Fetch one proposal by id to read its operations.',
  tags: ['proposals'],
  request: {
    params: WorkspaceIdParam,
    query: ListQuery,
  },
  responses: {
    200: {
      description: 'A page of matching proposals.',
      content: { 'application/json': { schema: ProposalListResponse } },
    },
    400: ValidationFailureResponse,
  },
})

const getProposalRoute = createRoute({
  method: 'get',
  path: '/{proposalId}',
  operationId: 'getProposal',
  summary: 'Fetch a single proposal by id.',
  tags: ['proposals'],
  request: { params: ProposalIdParam },
  responses: {
    200: {
      description: 'The requested proposal.',
      content: { 'application/json': { schema: Proposal } },
    },
    404: NotFoundResponse,
  },
})

const validateProposalRoute = createRoute({
  method: 'get',
  path: '/{proposalId}/validate',
  operationId: 'validateProposal',
  summary: 'Pre-apply check that returns the validation issues a proposal would hit if applied now.',
  description: 'Checks the proposal merged onto the graph as it stands, with each unsettled conflict keeping the graph\'s value. Conflicts are not issues, so read them from the proposal\'s merge.',
  tags: ['proposals'],
  request: { params: ProposalIdParam },
  responses: {
    200: {
      description: 'Validation result for the proposal against the current graph.',
      content: { 'application/json': { schema: ValidationResult } },
    },
    404: NotFoundResponse,
  },
})

const mergeProposalRoute = createRoute({
  method: 'get',
  path: '/{proposalId}/merge',
  operationId: 'getProposalMerge',
  summary: 'The proposal merged onto the graph as it stands, with each conflict a person must settle before it applies.',
  description: 'A change the graph agrees with is folded in or dropped, evidence joined. A field the graph changed one way since the proposal was written, and the proposal another, is a conflict.',
  tags: ['proposals'],
  request: { params: ProposalIdParam },
  responses: {
    200: {
      description: 'The merge.',
      content: { 'application/json': { schema: ProposalMerge } },
    },
    404: NotFoundResponse,
  },
})
const putMergeSuggestionsRoute = createRoute(forRuns({
  method: 'put',
  path: '/{proposalId}/merge-suggestions',
  operationId: 'putMergeSuggestions',
  summary: 'Write the two versions of conflicting prose fields into one, for a person to take or leave.',
  description: 'Only fields the merge reports as conflicting are accepted. Nothing is applied. The person reviewing the proposal picks the suggestion or a side.',
  tags: ['proposals'],
  request: {
    params: ProposalIdParam,
    body: { content: { 'application/json': { schema: MergeSuggestionsBody } } },
  },
  responses: {
    200: {
      description: 'The proposal with its suggestions.',
      content: { 'application/json': { schema: Proposal } },
    },
    400: ValidationFailureResponse,
    403: ForbiddenResponse,
    404: NotFoundResponse,
    409: ConflictResponse,
  },
}, ['build']))
const startMergeSuggestionRoute = createRoute(forRuns({
  method: 'post',
  path: '/{proposalId}/merge-suggestion',
  operationId: 'startMergeSuggestion',
  summary: 'Start the ontology\'s skill that writes this proposal\'s conflicting prose fields into one.',
  tags: ['proposals'],
  request: { params: ProposalIdParam },
  responses: {
    202: {
      description: 'The run started.',
      content: { 'application/json': { schema: MergeSuggestionStarted } },
    },
    400: ValidationFailureResponse,
    403: ForbiddenResponse,
    404: NotFoundResponse,
    409: { description: 'A run is already writing suggestions for this proposal.', content: ProblemJsonResponseContent },
  },
}, []))
const applyProposalRoute = createRoute(forRuns({
  method: 'post',
  path: '/{proposalId}/apply',
  operationId: 'applyProposal',
  summary: 'Apply a proposal to the graph. Human-triggered in the UI.',
  tags: ['proposals'],
  request: {
    params: ProposalIdParam,
    body: { content: { 'application/json': { schema: ApplyBody } } },
  },
  responses: {
    200: {
      description: 'The updated proposal.',
      content: { 'application/json': { schema: Proposal } },
    },
    400: ValidationFailureResponse,
    404: NotFoundResponse,
    409: ConflictResponse,
  },
}, []))

const rejectProposalRoute = createRoute(forRuns({
  method: 'post',
  path: '/{proposalId}/reject',
  operationId: 'rejectProposal',
  summary: 'Reject a proposal with a rationale. Human-triggered in the UI.',
  tags: ['proposals'],
  request: {
    params: ProposalIdParam,
    body: { content: { 'application/json': { schema: RejectBody } } },
  },
  responses: {
    200: {
      description: 'The updated proposal.',
      content: { 'application/json': { schema: Proposal } },
    },
    404: NotFoundResponse,
  },
}, []))

export function createProposalsRouter(deps: ProposalsRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()
  // Reading the queue is the Build surface's lower half, gated as one resource.
  // Filing a proposal goes through a draft, in proposalDrafts.ts.
  router.on('GET', ['/', '/:proposalId', '/:proposalId/validate', '/:proposalId/merge'], requirePermission('handoff.read'))
  // Apply and reject settle a handoff, Owner and Maintainer only.
  // Guests never see the buttons, so this is what makes a direct curl 403.
  router.use('/:proposalId/apply', requirePermission('handoff.write'))
  router.use('/:proposalId/reject', requirePermission('handoff.write'))
  // Starting the merge skill is a run of that skill on a proposal,
  // so it takes both the right to settle the proposal and the right to run the skill.
  router.use('/:proposalId/merge-suggestion', requirePermission('handoff.write'))
  router.use('/:proposalId/merge-suggestion', requirePermission('skill.run', async (context) => {
    const workspaceId = getWorkspaceId(context)
    const skillId = await deps.mergeSuggestionService.skillFor(workspaceId)
    if (!skillId || !deps.skillRegistry)
      return undefined
    const manifest = await deps.skillRegistry.get(await deps.workspaceService.findById(workspaceId), skillId)
    return { skill: manifest.toData().frontmatter, skillId }
  }))
  // The skill the ontology binds writes these, and a person with the right to settle the proposal may too.
  router.use('/:proposalId/merge-suggestions', requireRunOrPermission('handoff.write'))

  async function loadVisible(context: Context, proposalId: ProposalId): Promise<ProposalEntity> {
    const proposal = await deps.proposalRepository.load(proposalId)
    assertEntityInWorkspace(getWorkspaceId(context), proposal.workspaceId, 'Proposal', proposalId)
    requireVisible(context, proposal)
    return proposal
  }

  /**
   * Refuse a proposal that belongs to somebody else.
   *
   * Reported as absent rather than forbidden, so the answer never confirms that another person's proposal exists.
   */
  function requireVisible(context: Context, proposal: ProposalEntity): void {
    if (!getViewerContext(context) || seesEveryone(context))
      return
    if (!handoffVisibleTo(proposal.toData(), getUserId(context)))
      throw new NotFoundError(`Proposal "${proposal.id}" not found`)
  }

  router.openapi(listProposalsRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { status, skillRunId, limit, offset, showAll } = context.req.valid('query')
    const statuses = status === undefined ? undefined : Array.isArray(status) ? status : [status]
    const viewerId = handoffViewerId(context, showAll)
    const proposals = await deps.proposalRepository.list({
      workspaceId,
      statuses,
      ...(skillRunId ? { skillRunId } : {}),
      ...(viewerId ? { viewerId } : {}),
    })
    const page = paginate(proposals, limit, offset)
    return context.json({ items: page.items.map(proposal => proposal.toSummary()), total: page.total }, 200)
  })

  router.openapi(getProposalRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { proposalId } = context.req.valid('param')
    const proposal = await deps.proposalRepository.load(proposalId)
    assertEntityInWorkspace(workspaceId, proposal.workspaceId, 'Proposal', proposalId)
    requireVisible(context, proposal)
    return context.json(proposal.toData(), 200)
  })

  // Checks what applying would write now, so a change the graph already agrees with is not reported as an error.
  router.openapi(validateProposalRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { proposalId } = context.req.valid('param')
    await loadVisible(context, proposalId)
    const workspace = await deps.workspaceService.findById(workspaceId)
    const snapshot = await deps.modelRepository.load(workspaceId)
    const { operations } = await deps.hitlService.mergeOf(proposalId)
    const result = await deps.modelValidationService.validateOperations(snapshot, operations, workspace)
    return context.json(result, 200)
  })

  router.openapi(mergeProposalRoute, async (context) => {
    const { proposalId } = context.req.valid('param')
    const proposal = await loadVisible(context, proposalId)
    const { operations, outcomes, conflicts, evidence, headCommit } = await deps.hitlService.mergeOf(proposalId)
    const standing = await deps.mergeSuggestionService.standing(getWorkspaceId(context), proposalId)
    const merge: ProposalMerge = {
      ...(proposal.baseCommit ? { baseCommit: proposal.baseCommit } : {}),
      ...(headCommit ? { headCommit } : {}),
      operations,
      outcomes,
      conflicts,
      evidence,
      suggestions: [...proposal.mergeSuggestions],
      ...(standing.skillId ? { suggestionSkillId: standing.skillId } : {}),
      suggesting: standing.running,
    }
    return context.json(merge, 200)
  })

  router.openapi(putMergeSuggestionsRoute, async (context) => {
    const { proposalId } = context.req.valid('param')
    await loadVisible(context, proposalId)
    const { suggestions } = context.req.valid('json')
    const skillRunId = getSkillRunId(context)
    await deps.mergeSuggestionService.write(getWorkspaceId(context), proposalId, suggestions, { userId: getUserId(context), ...(skillRunId ? { skillRunId } : {}) })
    return context.json((await deps.proposalRepository.load(proposalId)).toData(), 200)
  })

  router.openapi(startMergeSuggestionRoute, async (context) => {
    const { proposalId } = context.req.valid('param')
    await loadVisible(context, proposalId)
    const callerToken = extractBearerToken(context)
    const runId = await deps.mergeSuggestionService.start(getWorkspaceId(context), proposalId, {
      startedBy: getUserId(context),
      ...(callerToken ? { callerToken } : {}),
    })
    return context.json({ runId }, 202)
  })

  router.openapi(applyProposalRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { proposalId } = context.req.valid('param')
    const body = context.req.valid('json')
    const userId = body.userId ?? getUserId(context)
    const proposal = await deps.proposalRepository.load(proposalId)
    assertEntityInWorkspace(workspaceId, proposal.workspaceId, 'Proposal', proposalId)
    requireVisible(context, proposal)
    const applied = await deps.hitlService.applyProposal(proposalId, userId, body.resolutions ?? [])
    return context.json(applied.toData(), 200)
  })

  router.openapi(rejectProposalRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { proposalId } = context.req.valid('param')
    const { reason, userId: bodyUserId } = context.req.valid('json')
    const userId = bodyUserId ?? getUserId(context)
    const proposal = await deps.proposalRepository.load(proposalId)
    assertEntityInWorkspace(workspaceId, proposal.workspaceId, 'Proposal', proposalId)
    requireVisible(context, proposal)
    const rejected = await deps.hitlService.rejectProposal(proposalId, reason, userId)
    return context.json(rejected.toData(), 200)
  })

  return router
}
