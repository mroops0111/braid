import type { UnitNetworkProjection, WorkspaceRepository } from '@braidhq/core'
import { UnitNetwork } from '@braidhq/schema'
import { createRoute, OpenAPIHono } from '@hono/zod-openapi'
import { getWorkspaceId } from '../middleware/workspaceId.js'
import { WorkspaceIdParam } from './_shared.js'
import { loadWorkspaceById } from './helpers.js'

export interface UnitNetworkRouterDeps {
  readonly unitNetworkProjection: UnitNetworkProjection
  readonly workspaceRepository: WorkspaceRepository
}

const networkRoute = createRoute({
  method: 'get',
  path: '/',
  operationId: 'getUnitNetwork',
  summary: 'How the units of the workspace relate, through the graph that cites them.',
  description: 'One entry per unit of every unit-bearing source, and what relates them, sent as what each relation rests on rather than pair by pair, so a node many units cite is listed once. `unitRelations` in the schema package expands it into one relation per pair. Units relate when graph nodes cite both, when what they cite rolls up to one group, when a graph edge whose type declares a dependent end joins their groups, or when one names the other. Every judgement comes from the workspace ontology own declarations, so a different ontology yields a different network without this endpoint knowing either one.',
  tags: ['coverage'],
  request: { params: WorkspaceIdParam },
  responses: {
    200: {
      description: 'The unit network for this workspace.',
      content: { 'application/json': { schema: UnitNetwork } },
    },
  },
})

export function createUnitNetworkRouter(deps: UnitNetworkRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()

  router.openapi(networkRoute, async (context) => {
    const workspace = await loadWorkspaceById(getWorkspaceId(context), deps.workspaceRepository)
    return context.json(await deps.unitNetworkProjection.network(workspace), 200)
  })

  return router
}
