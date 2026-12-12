import type { HITLService, ModelRepository, ModelValidationService, Proposal as ProposalEntity, ProposalRepository, WorkspaceService } from '@braidhq/core'
import type { Context } from 'hono'
import { handoffVisibleTo, NotFoundError, paginate } from '@braidhq/core'
import { pageOf, Proposal, ProposalId, ProposalStatus, ProposalSummary, SkillRunId, UserId, ValidationResult } from '@braidhq/schema'
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { getUserId } from '../middleware/auth.js'
import { getViewerContext, requirePermission } from '../middleware/workspaceAccess.js'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { handoffViewerId, seesEveryone } from './_handoffViewer.js'
import { forRuns, NotFoundResponse, PageQuery, queryFlag, ValidationFailureResponse, WorkspaceIdParam } from './_shared.js'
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
}).openapi('ProposalApplyBody')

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
    404: NotFoundResponse,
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
  router.on('GET', ['/', '/:proposalId', '/:proposalId/validate'], requirePermission('handoff.read'))
  // Apply and reject settle a handoff, Owner and Maintainer only.
  // Guests never see the buttons, so this is what makes a direct curl 403.
  router.use('/:proposalId/apply', requirePermission('handoff.write'))
  router.use('/:proposalId/reject', requirePermission('handoff.write'))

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

  router.openapi(validateProposalRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { proposalId } = context.req.valid('param')
    const proposal = await deps.proposalRepository.load(proposalId)
    assertEntityInWorkspace(workspaceId, proposal.workspaceId, 'Proposal', proposalId)
    requireVisible(context, proposal)
    const workspace = await deps.workspaceService.findById(workspaceId)
    const snapshot = await deps.modelRepository.load(workspaceId)
    const result = await deps.modelValidationService.validateOperations(snapshot, proposal.operations, workspace)
    return context.json(result, 200)
  })

  router.openapi(applyProposalRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { proposalId } = context.req.valid('param')
    const body = context.req.valid('json')
    const userId = body.userId ?? getUserId(context)
    const proposal = await deps.proposalRepository.load(proposalId)
    assertEntityInWorkspace(workspaceId, proposal.workspaceId, 'Proposal', proposalId)
    requireVisible(context, proposal)
    const applied = await deps.hitlService.applyProposal(proposalId, userId)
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
