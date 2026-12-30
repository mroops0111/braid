import type { WorkspaceService } from '@braidhq/core'
import type { WorkspaceId as WorkspaceIdType, WorkspaceRole as WorkspaceRoleType } from '@braidhq/schema'
import type { InitialRolePolicy } from '../infrastructure/auth/InitialRolePolicy.js'
import type { SessionStore } from '../infrastructure/auth/SessionStore.js'
import type { UserRegistryFile } from '../infrastructure/users/UserRegistryFile.js'
import type { WorkspaceRegistryFile } from '../infrastructure/workspace/WorkspaceRegistryFile.js'
import { NotFoundError, ValidationError } from '@braidhq/core'
import { ServerRole, User, UserId, WorkspaceId, WorkspaceRole } from '@braidhq/schema'
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { getUserId } from '../middleware/auth.js'
import { requireServerCapability } from '../middleware/workspaceAccess.js'
import { NotFoundResponse, ValidationFailureResponse } from './_shared.js'

const Invite = z.object({
  email: z.string().email().describe('The address let in, matched against the one the person signs in with.'),
  invitedAt: z.string().datetime({ offset: true }),
  serverRole: ServerRole,
}).openapi('Invite')

const InviteListResponse = z.object({
  items: z.array(Invite),
}).openapi('InviteListResponse')

const InviteDraft = z.object({
  email: z.string().email().describe('The address to let in, matched against the one the person signs in with.'),
  serverRole: ServerRole.optional().describe('What to grant on arrival. Absent grants the lower of the two.'),
}).openapi('InviteDraft')

const EmailParam = z.object({
  email: z.string().email().describe('The invited address, as it was entered.').openapi({ param: { name: 'email', in: 'path' } }),
})

const UserIdParam = z.object({
  userId: UserId.openapi({ param: { name: 'userId', in: 'path' } }),
})

const AdminUserPatch = z.object({
  serverRole: ServerRole,
}).openapi('AdminUserPatch')

const AdminUserWorkspace = z.object({
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
}).openapi('AdminUserWorkspace')

const AdminUserView = User.extend({
  workspaces: z.array(AdminUserWorkspace),
}).openapi('AdminUserView')

const UserListResponse = z.object({
  items: z.array(AdminUserView),
}).openapi('AdminUserListResponse')

export interface AdminRouterDeps {
  userRegistry: UserRegistryFile
  initialRolePolicy: InitialRolePolicy
  workspaceRegistry: WorkspaceRegistryFile
  workspaceService: WorkspaceService
  /** Absent on a server with no sign-in, where there are no sessions to end. */
  sessionStore?: SessionStore
}

const listInvitesRoute = createRoute({
  method: 'get',
  path: '/invites',
  operationId: 'listInvites',
  summary: 'List pending invites. Admin only.',
  tags: ['admin'],
  responses: {
    200: {
      description: 'A list of invites.',
      content: { 'application/json': { schema: InviteListResponse } },
    },
    403: {
      description: 'Caller is not an admin.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
  },
})

const addInviteRoute = createRoute({
  method: 'post',
  path: '/invites',
  operationId: 'addInvite',
  summary: 'Set the server role a person starts with when they first sign in. Admin only.',
  tags: ['admin'],
  request: { body: { content: { 'application/json': { schema: InviteDraft } } } },
  responses: {
    201: {
      description: 'The created invite.',
      content: { 'application/json': { schema: Invite } },
    },
    400: ValidationFailureResponse,
    403: {
      description: 'Caller is not an admin.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
  },
})

const revokeInviteRoute = createRoute({
  method: 'delete',
  path: '/invites/{email}',
  operationId: 'revokeInvite',
  summary: 'Revoke a pending invite. Admin only. Idempotent.',
  tags: ['admin'],
  request: { params: EmailParam },
  responses: {
    204: { description: 'Invite removed (or never existed).' },
    403: {
      description: 'Caller is not an admin.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
  },
})

const listUsersRoute = createRoute({
  method: 'get',
  path: '/users',
  operationId: 'listUsersAdmin',
  summary: 'List all users on this server. Admin only.',
  tags: ['admin'],
  responses: {
    200: {
      description: 'A list of users.',
      content: { 'application/json': { schema: UserListResponse } },
    },
    403: {
      description: 'Caller is not an admin.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
  },
})

const updateUserRoute = createRoute({
  method: 'patch',
  path: '/users/{userId}',
  operationId: 'updateUserAdmin',
  summary: 'Flip a user\'s server role. Admin only.',
  tags: ['admin'],
  request: {
    params: UserIdParam,
    body: { content: { 'application/json': { schema: AdminUserPatch } } },
  },
  responses: {
    200: {
      description: 'The updated user.',
      content: { 'application/json': { schema: User } },
    },
    404: NotFoundResponse,
    400: {
      description: 'Target is a service account.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
    403: {
      description: 'Caller is not an admin.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
  },
})

const deleteUserRoute = createRoute({
  method: 'delete',
  path: '/users/{userId}',
  operationId: 'deleteUserAdmin',
  summary: 'Delete a user record. Admin only. Idempotent. Does NOT clean up workspace memberships referencing this userId. Those rows become orphans.',
  tags: ['admin'],
  request: { params: UserIdParam },
  responses: {
    204: { description: 'User removed (or never existed).' },
    400: {
      description: 'Caller attempted to delete themselves, or the target is a service account.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
    403: {
      description: 'Caller is not an admin.',
      content: { 'application/problem+json': { schema: z.object({}).passthrough() } },
    },
  },
})

// Every boot reseeds a service account's kind and role, so an edit here reverts on the next restart.
// Meanwhile the component fails its checks with nothing to signal it.
function serviceAccountRefusal(userId: string): string {
  return `User "${userId}" is a service account. The server manages it, so its role and record cannot be changed.`
}

export function createAdminRouter(deps: AdminRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()
  router.use('*', requireServerCapability('server.manage', deps.userRegistry))

  router.openapi(listInvitesRoute, async (context) => {
    const items = await deps.initialRolePolicy.listInvites()
    return context.json({ items }, 200)
  })

  router.openapi(addInviteRoute, async (context) => {
    const draft = context.req.valid('json')
    const created = await deps.initialRolePolicy.addInvite({
      email: draft.email,
      ...(draft.serverRole ? { serverRole: draft.serverRole } : {}),
    })
    return context.json(created, 201)
  })

  router.openapi(revokeInviteRoute, async (context) => {
    const { email } = context.req.valid('param')
    await deps.initialRolePolicy.removeInvite(email)
    return context.body(null, 204)
  })

  router.openapi(listUsersRoute, async (context) => {
    const [users, workspaces, entries] = await Promise.all([
      deps.userRegistry.list(),
      deps.workspaceService.list(),
      deps.workspaceRegistry.listAllWithMembers(),
    ])
    // Map rootPath to workspaceId so each membership carries a human id, without exposing rootPath to the client.
    const idByRoot = new Map(workspaces.map(w => [w.rootPath, w.id]))
    const membershipByUser = new Map<string, Array<{ workspaceId: WorkspaceIdType, role: WorkspaceRoleType }>>()
    for (const entry of entries) {
      const workspaceId = idByRoot.get(entry.rootPath)
      if (!workspaceId)
        continue
      for (const member of entry.members) {
        const list = membershipByUser.get(member.userId) ?? []
        list.push({ workspaceId, role: member.role })
        membershipByUser.set(member.userId, list)
      }
    }
    const items = users.map(u => ({
      ...u,
      workspaces: membershipByUser.get(u.id) ?? [],
    }))
    return context.json({ items }, 200)
  })

  router.openapi(updateUserRoute, async (context) => {
    const { userId } = context.req.valid('param')
    const patch = context.req.valid('json')
    const existing = await deps.userRegistry.get(userId)
    if (!existing)
      throw new NotFoundError(`User "${userId}" not found`)
    if (existing.kind === 'service')
      throw new ValidationError(serviceAccountRefusal(userId))
    const updated = await deps.userRegistry.update(userId, { serverRole: patch.serverRole })
    return context.json(updated, 200)
  })

  router.openapi(deleteUserRoute, async (context) => {
    const { userId } = context.req.valid('param')
    const callerId = getUserId(context)
    // Don't let an admin delete themselves, a single-admin server would lock itself out otherwise.
    if (userId === callerId) {
      return context.json(
        {
          type: 'about:blank',
          title: 'Bad Request',
          status: 400,
          detail: 'You cannot delete your own user record.',
        },
        400,
        { 'Content-Type': 'application/problem+json' },
      )
    }
    // Ends the person's sessions here, but does not keep them out.
    // The authorization server decides that, and their next sign-in creates a fresh record.
    // Tolerated when missing, for idempotency.
    const existing = await deps.userRegistry.get(userId)
    if (existing?.kind === 'service')
      throw new ValidationError(serviceAccountRefusal(userId))
    await deps.sessionStore?.revokeAllForUser(userId)
    await deps.userRegistry.delete(userId)
    return context.body(null, 204)
  })

  return router
}
