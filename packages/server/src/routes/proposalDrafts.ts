import type { DraftOwner, ProposalDraftService } from '@braidhq/core'
import type { Context } from 'hono'
import type { RunOutputGate } from '../infrastructure/skill/RunOutputGate.js'
import {
  Proposal,
  ProposalDraft,
  ProposalDraftChanges,
  ProposalDraftDrop,
  ProposalDraftOpen,
  ProposalDraftUpdate,
  ProposalDraftWrite,
  ProposalId,
} from '@braidhq/schema'
import { createRoute, OpenAPIHono } from '@hono/zod-openapi'
import { getSkillRunId, getUserId } from '../middleware/auth.js'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { ConflictResponse, forRuns, NotFoundResponse, ValidationFailureResponse, WorkspaceIdParam } from './_shared.js'

export interface ProposalDraftsRouterDeps {
  proposalDraftService: ProposalDraftService
  /**
   * Holds a run to one outcome, a question or a proposal.
   * Absent, nothing is gated, which is what an in-memory composition without skills wants.
   */
  outputGate?: RunOutputGate
}

const DraftIdParam = WorkspaceIdParam.extend({
  draftId: ProposalId.openapi({ param: { name: 'draftId', in: 'path' } }),
})

const DraftResponse = {
  description: 'The draft as it stands.',
  content: { 'application/json': { schema: ProposalDraft } },
}

const WriteResponse = {
  description: 'What the draft holds after the write, with the issues found on the changes it touched.',
  content: { 'application/json': { schema: ProposalDraftWrite } },
}

// Every route is a run writing its own output, carried by its run token, so none sits behind the gate a person passes.
// A person may draft too, and the draft is then theirs alone.

const draftProposalRoute = createRoute(forRuns({
  method: 'post',
  path: '/',
  operationId: 'draftProposal',
  summary: 'Open a draft proposal with its proposal-level fields. Changes are put into it afterwards, and nobody reviews it until it is submitted.',
  description: 'One draft per run. The draft lasts as long as the run that opened it, and is discarded if the run ends without submitting it.',
  tags: ['proposals'],
  request: {
    params: WorkspaceIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftOpen } } },
  },
  responses: {
    201: DraftResponse,
    400: ValidationFailureResponse,
    409: ConflictResponse,
  },
}, ['build']))

const getProposalDraftRoute = createRoute(forRuns({
  method: 'get',
  path: '/{draftId}',
  operationId: 'getProposalDraft',
  summary: 'Read a draft back, every change with its key. Needed only when the draft\'s contents are no longer at hand.',
  tags: ['proposals'],
  request: { params: DraftIdParam },
  responses: {
    200: DraftResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const updateProposalRoute = createRoute(forRuns({
  method: 'patch',
  path: '/{draftId}',
  operationId: 'updateProposal',
  summary: 'Change a draft\'s proposal-level fields, such as its rationale. Its changes are left as they are.',
  tags: ['proposals'],
  request: {
    params: DraftIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftUpdate } } },
  },
  responses: {
    200: DraftResponse,
    400: ValidationFailureResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const putProposalChangesRoute = createRoute(forRuns({
  method: 'put',
  path: '/{draftId}/changes',
  operationId: 'putProposalChanges',
  summary: 'Add changes to a draft, each replacing any change already held for the same node or edge. To correct one node, put that node again.',
  description: 'The draft is checked against the live graph after the write, and the write is refused whole, leaving the draft as it was, when anything would fail. So an edge goes in the same call as a new node it needs. Warnings do not refuse a write. They come back with it.',
  tags: ['proposals'],
  request: {
    params: DraftIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftChanges } } },
  },
  responses: {
    200: WriteResponse,
    400: ValidationFailureResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const dropProposalChangesRoute = createRoute(forRuns({
  method: 'post',
  path: '/{draftId}/changes/drop',
  operationId: 'dropProposalChanges',
  summary: 'Take changes out of a draft by key. A node and the edges that need it are taken out in one call.',
  description: 'Refused whole, leaving the draft as it was, when the draft would then fail validation, such as an edge left pointing at a node no longer added.',
  tags: ['proposals'],
  request: {
    params: DraftIdParam,
    body: { content: { 'application/json': { schema: ProposalDraftDrop } } },
  },
  responses: {
    200: WriteResponse,
    400: ValidationFailureResponse,
    404: NotFoundResponse,
  },
}, ['build']))

const submitProposalRoute = createRoute(forRuns({
  method: 'post',
  path: '/{draftId}/submit',
  operationId: 'submitProposal',
  summary: 'Submit a draft for review. It becomes a pending proposal under the same id, and the draft is gone.',
  description: 'Nothing in the graph changes here. A person applies every operation in the proposal or none.',
  tags: ['proposals'],
  request: { params: DraftIdParam },
  responses: {
    201: {
      description: 'The saved proposal.',
      content: { 'application/json': { schema: Proposal } },
    },
    400: ValidationFailureResponse,
    404: NotFoundResponse,
    409: ConflictResponse,
  },
}, ['build']))

export function createProposalDraftsRouter(deps: ProposalDraftsRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()
  const drafts = deps.proposalDraftService

  router.openapi(draftProposalRoute, async (context) => {
    const skillRunId = getSkillRunId(context)
    deps.outputGate?.assertMayPropose(skillRunId)
    const draft = await drafts.open({
      workspaceId: getWorkspaceId(context),
      owner: ownerOf(context),
      fields: context.req.valid('json'),
    })
    return context.json(draft, 201)
  })

  router.openapi(getProposalDraftRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    return context.json(drafts.get(getWorkspaceId(context), draftId, ownerOf(context)), 200)
  })

  router.openapi(updateProposalRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    return context.json(await drafts.update(getWorkspaceId(context), draftId, ownerOf(context), context.req.valid('json')), 200)
  })

  router.openapi(putProposalChangesRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    const { changes } = context.req.valid('json')
    return context.json(await drafts.put(getWorkspaceId(context), draftId, ownerOf(context), changes), 200)
  })

  router.openapi(dropProposalChangesRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    const { keys } = context.req.valid('json')
    return context.json(await drafts.drop(getWorkspaceId(context), draftId, ownerOf(context), keys), 200)
  })

  router.openapi(submitProposalRoute, async (context) => {
    const { draftId } = context.req.valid('param')
    deps.outputGate?.assertMayPropose(getSkillRunId(context))
    const proposal = await drafts.submit(getWorkspaceId(context), draftId, ownerOf(context), getUserId(context))
    return context.json(proposal.toData(), 201)
  })

  return router
}

/** A run owns what it drafts, and a person what they draft when no run is calling. */
function ownerOf(context: Context): DraftOwner {
  const runId = getSkillRunId(context)
  return runId ? { runId } : { userId: getUserId(context) }
}
