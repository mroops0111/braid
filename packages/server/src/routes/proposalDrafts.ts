import type { DraftAuthor, ProposalDraftService } from '@braidhq/core'
import type { Context, MiddlewareHandler } from 'hono'
import type { RunOutputGate } from '../infrastructure/skill/RunOutputGate.js'
import {
  Proposal,
  ProposalDraft,
  ProposalDraftChanges,
  ProposalDraftCreate,
  ProposalDraftDrop,
  ProposalDraftPatch,
  ProposalDraftWrite,
  ProposalId,
} from '@braidhq/schema'
import { createRoute, OpenAPIHono } from '@hono/zod-openapi'
import { getSkillRunId, getUserId } from '../middleware/auth.js'
import { requirePermission } from '../middleware/workspaceAccess.js'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { ForbiddenResponse, forRuns, NotFoundResponse, ProblemJsonResponseContent, ValidationFailureResponse, WorkspaceIdParam } from './_shared.js'

export interface ProposalDraftsRouterDeps {
  proposalDraftService: ProposalDraftService
  /**
   * Holds a run to one outcome, a question or a proposal.
   * Absent, nothing is gated, which is what an in-memory composition without skills wants.
   */
  outputGate?: RunOutputGate
}

const DraftIdParam = WorkspaceIdParam.extend({
  draftId: ProposalId.describe('The draft, as opening it returned its id. Gone once submitted or discarded, and when the run that opened it ends.')
    .openapi({ param: { name: 'draftId', in: 'path' } }),
})

const DraftResponse = {
  description: 'The draft as it stands.',
  content: { 'application/json': { schema: ProposalDraft } },
}

const WriteResponse = {
  description: 'What the draft holds after the write, with what validation finds on the changes it touched.',
  content: { 'application/json': { schema: ProposalDraftWrite } },
}

const RefusedWriteResponse = {
  description: 'The write would leave an edge without one of its ends, or the changes break a rule of their own, such as one target changed twice in one call. Nothing was written.',
  content: ProblemJsonResponseContent,
}

const AlreadyOpenResponse = {
  description: 'This caller already has a draft open in the workspace, or the run may not file a proposal. The message says which.',
  content: ProblemJsonResponseContent,
}

const draftProposalRoute = createRoute(forRuns({
  method: 'post',
  path: '/',
  operationId: 'draftProposal',
  summary: 'Open a draft proposal with its proposal-level fields.',
  description: 'Changes are put into it afterwards, and nobody reviews it until it is submitted. A run holds one draft, and the draft is discarded if the run ends without submitting it.',
  tags: ['proposals'],
  request: {
    params: WorkspaceIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftCreate } } },
  },
  responses: {
    201: DraftResponse,
    400: ValidationFailureResponse,
    403: ForbiddenResponse,
    409: AlreadyOpenResponse,
  },
}, ['build']))

const getProposalDraftRoute = createRoute(forRuns({
  method: 'get',
  path: '/{draftId}',
  operationId: 'getProposalDraft',
  summary: 'Read a draft back, every change with its key.',
  description: 'Needed only when what the draft holds is no longer at hand.',
  tags: ['proposals'],
  request: { params: DraftIdParam },
  responses: {
    200: DraftResponse,
    403: ForbiddenResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const updateProposalDraftRoute = createRoute(forRuns({
  method: 'patch',
  path: '/{draftId}',
  operationId: 'updateProposalDraft',
  summary: 'Change a draft\'s proposal-level fields, such as its rationale.',
  description: 'The changes it holds are left as they are.',
  tags: ['proposals'],
  request: {
    params: DraftIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftPatch } } },
  },
  responses: {
    200: DraftResponse,
    400: ValidationFailureResponse,
    403: ForbiddenResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const putProposalChangesRoute = createRoute(forRuns({
  method: 'put',
  path: '/{draftId}/changes',
  operationId: 'putProposalChanges',
  summary: 'Put changes into a draft, each held under the node or edge it targets.',
  description: [
    'To correct one node or edge, put it again.',
    'A write that would leave an edge without one of its ends is refused whole, so a new node and the edges that need it go in one call.',
    'Anything else validation finds, error or warning, is kept with the draft and reported on the changes it concerns. An error blocks submitting until a later put fixes it.',
  ].join(' '),
  tags: ['proposals'],
  request: {
    params: DraftIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftChanges } } },
  },
  responses: {
    200: WriteResponse,
    400: RefusedWriteResponse,
    403: ForbiddenResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const dropProposalChangesRoute = createRoute(forRuns({
  method: 'post',
  path: '/{draftId}/changes/drop',
  operationId: 'dropProposalChanges',
  summary: 'Take changes out of a draft by key.',
  description: 'A node and the edges that need it are taken out in one call, since a drop that would leave an edge without one of its ends is refused whole.',
  tags: ['proposals'],
  request: {
    params: DraftIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftDrop } } },
  },
  responses: {
    200: WriteResponse,
    400: RefusedWriteResponse,
    403: ForbiddenResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const submitProposalDraftRoute = createRoute(forRuns({
  method: 'post',
  path: '/{draftId}/submit',
  operationId: 'submitProposalDraft',
  summary: 'Submit a draft for review, as a pending proposal under the same id. The draft is gone afterwards.',
  description: 'Refused while validation still finds an error in the draft. Nothing in the graph changes here, since a person applies every operation in the proposal or none.',
  tags: ['proposals'],
  request: { params: DraftIdParam },
  responses: {
    201: {
      description: 'The saved proposal.',
      content: { 'application/json': { schema: Proposal } },
    },
    400: {
      description: 'Validation still finds an error in the draft, and `issues[]` names each, or the draft holds no changes at all. The draft is kept either way.',
      content: ProblemJsonResponseContent,
    },
    403: ForbiddenResponse,
    404: NotFoundResponse,
    409: {
      description: 'The run may not file a proposal now, such as one that already filed one or is waiting on its own question.',
      content: ProblemJsonResponseContent,
    },
  },
}, ['build']))

const discardProposalDraftRoute = createRoute(forRuns({
  method: 'delete',
  path: '/{draftId}',
  operationId: 'discardProposalDraft',
  summary: 'Throw a draft away without submitting it.',
  description: 'For a run that decides to ask a question or stop instead of proposing, so its run does not end holding unsubmitted work.',
  tags: ['proposals'],
  request: { params: DraftIdParam },
  responses: {
    204: { description: 'The draft is gone.' },
    403: ForbiddenResponse,
    404: NotFoundResponse,
  },
}, ['build']))

/**
 * A person files a proposal only with the right to settle one.
 *
 * A run is let through, since starting it already passed `skill.run` for its skill.
 */
const handoffWrite = requirePermission('handoff.write')
const runOrHandoffWriter: MiddlewareHandler = async (context, next) => {
  if (getSkillRunId(context))
    return next()
  return handoffWrite(context, next)
}

export function createProposalDraftsRouter(deps: ProposalDraftsRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()
  const drafts = deps.proposalDraftService
  router.use('*', runOrHandoffWriter)

  router.openapi(draftProposalRoute, async (context) => {
    deps.outputGate?.assertMayPropose(getSkillRunId(context))
    const draft = await drafts.open({
      workspaceId: getWorkspaceId(context),
      author: authorOf(context),
      fields: context.req.valid('json'),
    })
    return context.json(draft, 201)
  })

  router.openapi(getProposalDraftRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    return context.json(await drafts.get(getWorkspaceId(context), draftId, authorOf(context)), 200)
  })

  router.openapi(updateProposalDraftRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    return context.json(await drafts.update(getWorkspaceId(context), draftId, authorOf(context), context.req.valid('json')), 200)
  })

  router.openapi(putProposalChangesRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    const { changes } = context.req.valid('json')
    return context.json(await drafts.put(getWorkspaceId(context), draftId, authorOf(context), changes), 200)
  })

  router.openapi(dropProposalChangesRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    const { keys } = context.req.valid('json')
    return context.json(await drafts.drop(getWorkspaceId(context), draftId, authorOf(context), keys), 200)
  })

  router.openapi(submitProposalDraftRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    deps.outputGate?.assertMayPropose(getSkillRunId(context))
    const proposal = await drafts.submit(getWorkspaceId(context), draftId, authorOf(context))
    return context.json(proposal.toData(), 201)
  })

  router.openapi(discardProposalDraftRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    await drafts.discard(getWorkspaceId(context), draftId, authorOf(context))
    return context.body(null, 204)
  })

  return router
}

/** A run acts for the person who started it, and a person with no run acts for themselves. */
function authorOf(context: Context): DraftAuthor {
  const runId = getSkillRunId(context)
  const userId = getUserId(context)
  return runId ? { kind: 'run', runId, userId } : { kind: 'person', userId }
}
