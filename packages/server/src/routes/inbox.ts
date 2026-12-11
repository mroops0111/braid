import type { ClarificationRepository, ProposalRepository } from '@braidhq/core'
import { paginate, queueInbox } from '@braidhq/core'
import { InboxCounts, InboxItem, InboxKind } from '@braidhq/schema'
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { requirePermission } from '../middleware/workspaceAccess.js'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { handoffViewerId } from './_handoffViewer.js'
import { forRuns, PageQuery, WorkspaceIdParam } from './_shared.js'

export interface InboxRouterDeps {
  proposalRepository: ProposalRepository
  clarificationRepository: ClarificationRepository
}

const InboxQuery = PageQuery.extend({
  kind: InboxKind.optional(),
  showAll: z.coerce.boolean().optional().openapi({ description: 'Requires workspace.manage: drop the personal filter, so every member\'s unsettled work is visible.' }),
})

const InboxResponse = z.object({
  items: z.array(InboxItem),
  total: z.number().int().nonnegative().openapi({ description: 'Items of the asked kind, before `limit` and `offset` cut the page.' }),
  counts: InboxCounts,
}).openapi('InboxResponse')

/**
 * Studio's review queue, which no run is shown.
 *
 * A proposal comes whole here, since a reviewer's queue places each one on the map from its operations,
 * so a page of this costs far more than the summaries a run lists.
 */
const listInboxRoute = createRoute(forRuns({
  method: 'get',
  path: '/',
  operationId: 'listInbox',
  summary: 'Page through what waits on a person, questions and proposals together.',
  description: 'Runs parked on questions lead, then standing questions, then proposals newest first. `counts` covers both kinds whatever `kind` keeps.',
  tags: ['inbox'],
  request: {
    params: WorkspaceIdParam,
    query: InboxQuery,
  },
  responses: {
    200: {
      description: 'A page of the queue.',
      content: { 'application/json': { schema: InboxResponse } },
    },
  },
}, []))

export function createInboxRouter(deps: InboxRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()
  router.use('/', requirePermission('handoff.read'))

  router.openapi(listInboxRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { kind, showAll, limit, offset } = context.req.valid('query')
    const viewerId = handoffViewerId(context, showAll)
    const filter = { workspaceId, ...(viewerId ? { viewerId } : {}) }
    const [pending, proposals] = await Promise.all([
      deps.clarificationRepository.list({ ...filter, statuses: ['pending'] }),
      deps.proposalRepository.list({ ...filter, statuses: ['pending'] }),
    ])
    const queue = queueInbox({
      pending: pending.map(clarification => clarification.toData()),
      proposals: proposals.map(proposal => proposal.toData()),
    })
    const proposalCount = queue.filter(item => item.kind === 'proposal').length
    const kept = kind === undefined ? queue : queue.filter(item => (item.kind === 'proposal') === (kind === 'proposals'))
    const page = paginate(kept, limit, offset)
    return context.json({
      items: page.items,
      total: page.total,
      counts: { clarifications: queue.length - proposalCount, proposals: proposalCount },
    }, 200)
  })

  return router
}
