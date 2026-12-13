import type { ReactorCycleRepository } from '@braidhq/core'
import { NotFoundError, paginate } from '@braidhq/core'
import { pageOf, ReactorCycle, ReactorCycleId } from '@braidhq/schema'
import { createRoute, OpenAPIHono } from '@hono/zod-openapi'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { NotFoundResponse, PageQuery, ValidationFailureResponse, WorkspaceIdParam } from './_shared.js'

const CycleIdParam = WorkspaceIdParam.extend({
  cycleId: ReactorCycleId.openapi({ param: { name: 'cycleId', in: 'path' } }),
})

const ListResponse = pageOf(ReactorCycle, 'ReactorCycleListResponse')

export interface ReactorCyclesRouterDeps {
  reactorCycleRepository: ReactorCycleRepository
}

const listRoute = createRoute({
  method: 'get',
  path: '/',
  operationId: 'listReactorCycles',
  summary: 'List reactor passes for a workspace, newest first.',
  description: 'One entry per reactor cycle. The full timeline (units + checkpoint) is on each entry, so the Activity page does not need a second round-trip to render the list.',
  tags: ['reactor'],
  request: { params: WorkspaceIdParam, query: PageQuery },
  responses: {
    200: {
      description: 'A page of the reactor passes recorded for this workspace.',
      content: { 'application/json': { schema: ListResponse } },
    },
    400: ValidationFailureResponse,
  },
})

const getRoute = createRoute({
  method: 'get',
  path: '/{cycleId}',
  operationId: 'getReactorCycle',
  summary: 'Fetch one reactor cycle by id.',
  description: 'The Activity page subscribes to the workspace event stream and refreshes this endpoint whenever a `reactor.unit.*` or `reactor.checkpoint.*` event fires for the open cycle.',
  tags: ['reactor'],
  request: { params: CycleIdParam },
  responses: {
    200: {
      description: 'The cycle record.',
      content: { 'application/json': { schema: ReactorCycle } },
    },
    404: NotFoundResponse,
  },
})

export function createReactorCyclesRouter(deps: ReactorCyclesRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()

  router.openapi(listRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { limit, offset } = context.req.valid('query')
    const passes = await deps.reactorCycleRepository.listByWorkspace(workspaceId)
    return context.json(paginate(passes, limit, offset), 200)
  })

  router.openapi(getRoute, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const { cycleId } = context.req.valid('param')
    const cycle = await deps.reactorCycleRepository.load(workspaceId, cycleId)
    if (!cycle)
      throw new NotFoundError(`Reactor cycle "${cycleId}" not found for workspace "${workspaceId}"`)
    return context.json(cycle, 200)
  })

  return router
}
