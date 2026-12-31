import type { HistoryService, PluginRegistry, SourceLoaderRunner, SourcePollingService, SourceSyncService, SourceSyncStateRepository, WorkspaceBootstrapService, WorkspaceService } from '@braidhq/core'
import type { AbsolutePath, ProductManifest, SourceDescriptor, SourceId as SourceIdType, Timestamp, UserId, WorkspaceId } from '@braidhq/schema'
import type { Context, MiddlewareHandler } from 'hono'
import type { UserRegistryFile } from '../infrastructure/users/UserRegistryFile.js'
import type { WorkspaceRegistryFile } from '../infrastructure/workspace/WorkspaceRegistryFile.js'
import { rm } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { NotFoundError, ValidationError, Workspace } from '@braidhq/core'
import {
  Locale,
  McpServerConfig,
  McpServerId,
  OntologyId,
  ProductManifestCreate,
  SourceDescriptor as SourceDescriptorSchema,
  SourceId,
  SourceSyncPolicy,
  StorageDescriptor,
  WorkspacePollingConfig,
  Workspace as WorkspaceSchema,
} from '@braidhq/schema'
import { createRoute, OpenAPIHono } from '@hono/zod-openapi'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { isUnder, pathExists } from '../infrastructure/_shared/paths.js'
import { fillManifestDefaults, updateProductManifest, writeProductManifest } from '../infrastructure/workspace/productManifestWriter.js'
import { getUserId } from '../middleware/auth.js'
import { requirePermission, requireServerCapability, workspaceAccessMiddleware } from '../middleware/workspaceAccess.js'
import { getWorkspaceId, workspaceIdMiddleware } from '../middleware/workspaceId.js'
import { mcpReadTool } from './_shared.js'

// Folder name resolved under the server-managed `workspacesRoot`, default `~/.braid/workspaces/`.
// Slug-only so name == folder == workspace id.
// Rejects `/`, `..` and other path-traversal cases.
const WorkspaceFolderName = z.string().min(1).regex(
  /^[a-z0-9][a-z0-9-]*$/,
  'Workspace name must be lowercase letters, digits, or dashes; must start with a letter or digit.',
)

const ScaffoldBodySchema = z.object({
  name: WorkspaceFolderName,
  manifest: ProductManifestCreate,
})

const PatchWorkspaceBodySchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  ontologyId: OntologyId.optional(),
  storage: StorageDescriptor.optional(),
  mcpServers: z.array(McpServerConfig).optional(),
  polling: WorkspacePollingConfig.optional(),
  autoJoinAs: z.literal('guest').nullable().optional(),
  // `null` clears it, so runs go back to being told nothing.
  language: Locale.nullable().optional(),
}).refine(body => Object.keys(body).length > 0, { message: 'PATCH body must contain at least one field' })

// Per-item PATCH bodies.
// An empty string for `description` clears the field, absent means leave as-is.
const PatchSourceBodySchema = z.object({
  description: z.string().optional(),
  // `null` turns automatic refresh off, mirroring how `description: ''` clears.
  sync: SourceSyncPolicy.nullable().optional(),
}).refine(body => Object.keys(body).length > 0, { message: 'PATCH body must contain at least one field' })

const PatchMcpServerBodySchema = z.object({
  description: z.string().optional(),
}).refine(body => Object.keys(body).length > 0, { message: 'PATCH body must contain at least one field' })

export interface WorkspacesRouterDeps {
  workspaceService: WorkspaceService
  sourceLoaderRunner: SourceLoaderRunner
  /**
   * Sync goes through the service, so the pass is locked and recorded.
   * Provisioning stays on the runner, a scaffold has no prior state to guard.
   */
  sourceSyncService: SourceSyncService
  /** Started and stopped in step with the workspace's polling flag, so the toggle takes effect without a restart. */
  sourcePollingService: SourcePollingService
  syncStateRepository: SourceSyncStateRepository
  workspacesRoot: AbsolutePath
  /**
   * Used at scaffold time to look up the chosen ontology,
   * and validate that the manifest carries every role it requires.
   */
  pluginRegistry: PluginRegistry
  /**
   * What a scaffold writes when the submitted manifest names no ontology.
   * Absent falls to the coding preset's `ddd`.
   */
  defaultOntologyId?: OntologyId
  bootstrap?: WorkspaceBootstrapService
  /**
   * Optional.
   * When present, `GET /workspaces` filters to member ones, and newly registered workspaces stamp the caller as owner.
   * Absent in tests that don't exercise membership.
   */
  workspaceRegistry?: WorkspaceRegistryFile
  /**
   * Optional.
   * When present, server admins see every workspace, regardless of membership.
   * Without this, only direct membership controls visibility.
   */
  userRegistry?: UserRegistryFile
  /**
   * Optional.
   * When present, manifest edits (sources, mcp servers, workspace fields) commit as their own `config` entry,
   * instead of riding along on the next unrelated commit.
   * Absent in tests without git.
   */
  historyService?: HistoryService
  /**
   * Joins users already registered here to a workspace that opened to them.
   * Absent where the deployment models no membership.
   */
  backfillGuests?: (rootPath: AbsolutePath, role: 'guest') => Promise<void>
}

// Commit a PRODUCT.md edit as its own `config` history entry.
// No-op without a wired historyService, as in in-memory tests.
async function commitConfigChange(
  deps: WorkspacesRouterDeps,
  workspaceId: WorkspaceId,
  userId: UserId,
  subject: string,
  sourceId?: SourceIdType,
): Promise<void> {
  await deps.historyService?.commitWorkspaceChange(workspaceId, {
    kind: 'config',
    subject: subject.slice(0, 120),
    userId,
    ...(sourceId ? { sourceId } : {}),
  })
}

const WorkspaceListResponse = z.object({
  items: z.array(WorkspaceSchema),
}).openapi('WorkspaceListResponse')

// Every other read tool is workspace-scoped, so without this one an MCP client has no way to learn an id.
// The projection drops `rootPath` and the manifest,
// which name a path on the host and the credentials-shaped source config,
// neither of which a caller needs in order to pick a workspace.
const listWorkspacesRoute = createRoute(mcpReadTool({
  method: 'get',
  path: '/',
  operationId: 'listWorkspaces',
  summary: 'List the workspaces visible to the caller.',
  tags: ['workspaces'],
  responses: {
    200: {
      description: 'The visible workspaces. Server admins see every one, other users see their own memberships.',
      content: { 'application/json': { schema: WorkspaceListResponse } },
    },
  },
}, {
  description: 'The workspaces the caller can see. Start here, then pass an id to the other tools.',
  response: '{"items": [items.{"id": id, "name": productManifest.name, "description": productManifest.description}]}',
}))

export function createWorkspacesRouter(deps: WorkspacesRouterDeps): OpenAPIHono {
  const router = new OpenAPIHono()

  // Server-scope gate for creation, admin-only.
  // Skips without userRegistry, so in-memory tests stay open.
  const serverCreate = requireServerCapability('server.write', deps.userRegistry)

  // Workspace-scope gate composed inline per :workspaceId route below.
  // `workspaceIdMiddleware` resolves the path param onto the context, before `workspaceAccessMiddleware` reads it.
  // Skipping without the registries keeps in-memory tests open.
  const wsAccess = (deps.workspaceRegistry && deps.userRegistry)
    ? workspaceAccessMiddleware({
        registry: deps.workspaceRegistry,
        workspaceService: deps.workspaceService,
        userRegistry: deps.userRegistry,
      })
    : (async (_c: Context, next: () => Promise<void>) => { await next() }) as MiddlewareHandler

  router.openapi(listWorkspacesRoute, async (context) => {
    const all = await deps.workspaceService.list()
    if (!deps.workspaceRegistry)
      return context.json({ items: all.map(workspace => workspace.toData()) }, 200)
    // Server admins see every workspace for support and oversight.
    // Other users get filtered to direct membership.
    // Single-tenant local installs see everything, local-user is an admin owner seeded by the migration.
    const userId = getUserId(context)
    const me = await deps.userRegistry?.get(userId)
    if (me?.serverRole === 'admin')
      return context.json({ items: all.map(workspace => workspace.toData()) }, 200)
    const visible: Workspace[] = []
    for (const workspace of all) {
      const member = await deps.workspaceRegistry.getMember(workspace.rootPath, userId)
      if (member)
        visible.push(workspace)
    }
    return context.json({ items: visible.map(workspace => workspace.toData()) }, 200)
  })

  router.get('/:workspaceId', workspaceIdMiddleware, wsAccess, async (context) => {
    const workspaceId = getWorkspaceId(context)
    const workspace = await deps.workspaceService.findById(workspaceId)
    return context.json(workspace.toData())
  })

  // Create-only entrypoint.
  // Existing workspaces are auto-discovered on boot, surfaced in the sidebar, so the wizard never doubles as "open".
  // A conflict on submit is a 400 the UI can humanise, "pick a different name, or delete the existing one first".
  //
  // Writes PRODUCT.md with server-filled defaults, runs every loader-backed source's `provision`, then registers.
  // If provisioning fails, for example a bad git branch or scope,
  // we delete the PRODUCT.md just written and drop the parse cache,
  // so the retry sees a clean slate, not a stale half-created workspace.
  router.post('/scaffold', serverCreate, zValidator('json', ScaffoldBodySchema), async (context) => {
    const { name, manifest: draft } = context.req.valid('json')
    const rootPath = join(deps.workspacesRoot, name) as AbsolutePath
    const productPath = join(rootPath, 'PRODUCT.md')

    if (await pathExists(productPath)) {
      throw new ValidationError(
        `A workspace named "${name}" already exists. Open it from the sidebar, or delete it first to recreate with the same name.`,
      )
    }

    const manifest = fillManifestDefaults(draft, deps.defaultOntologyId)
    // Each ontology declares which source roles it needs to function.
    // Reject scaffolds that omit a role the ontology declares required, before any writes,
    // so the wizard can name the missing role precisely, rather than reporting a post-scaffold validation error.
    const ontology = deps.pluginRegistry.findOntology(manifest.ontologyId)
    // An unregistered ontology only surfaces later, at the first batch,
    // so a build that registers any at all rejects the mismatch here.
    const registeredOntologies = deps.pluginRegistry.ontologies()
    if (!ontology && registeredOntologies.length > 0) {
      throw new ValidationError(
        `Ontology "${manifest.ontologyId}" is not registered on this server. `
        + `Available: ${registeredOntologies.map(o => `"${o.ontologyId}"`).join(', ')}.`,
      )
    }
    const requiredRoles = (ontology?.sourceRoles ?? []).filter(role => role.required).map(role => role.id)
    if (requiredRoles.length > 0) {
      const presentRoles = new Set(manifest.sources.map(s => s.role))
      const missing = requiredRoles.filter(r => !presentRoles.has(r))
      if (missing.length > 0) {
        throw new ValidationError(
          `Workspace requires source role${missing.length === 1 ? '' : 's'} ${missing.map(r => `"${r}"`).join(', ')} `
          + `for ontology "${manifest.ontologyId}". Add a source of each role before creating the workspace.`,
        )
      }
    }
    await writeProductManifest(rootPath, manifest, manifest.description)
    try {
      const workspace = await deps.workspaceService.load(rootPath)
      const provisionOutcomes = await deps.sourceLoaderRunner.provisionAll(workspace)
      await deps.workspaceService.save(workspace)
      // After save, since the sync-state store resolves a workspace's path, through the registration this call writes.
      await deps.sourceSyncService.recordProvisioned(workspace, provisionOutcomes)
      await deps.bootstrap?.ensure(workspace)
      await ensureCallerOwner(deps.workspaceRegistry, workspace.rootPath, getUserId(context))
      return context.json({
        workspace: workspace.toData(),
        provision: provisionOutcomes.map(o => ({ sourceId: o.sourceId, ...o.report })),
      }, 201)
    }
    catch (error) {
      await rm(productPath, { force: true })
      deps.workspaceService.invalidate(rootPath)
      throw error
    }
  })

  // Add a source to an existing workspace.
  // Rewrites PRODUCT.md, and runs `provision` if the source is loader-backed,
  // so the local filesystem is populated before a skill runs on it.
  router.post('/:workspaceId/sources', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), zValidator('json', SourceDescriptorSchema), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const source = context.req.valid('json') as SourceDescriptor
    const workspace = await deps.workspaceService.findById(workspaceId)
    if (workspace.findSource(source.name))
      throw new ValidationError(`Source "${source.name}" already exists in workspace "${workspaceId}"`)

    const nextManifest = withSources(workspace.productManifest, [...workspace.sources, source])
    await updateProductManifest(workspace.rootPath, nextManifest)
    await commitConfigChange(deps, workspaceId, getUserId(context), `added source ${source.name}`, source.id)
    const updated = await reload(deps.workspaceService, workspace.rootPath)

    let provision: ProvisionSummary | undefined
    if (source.kind === 'filesystem' && source.loader) {
      const report = await deps.sourceSyncService.syncNow(updated, source.id)
      provision = { sourceId: source.id, ...report }
    }
    return context.json({ workspace: updated.toData(), ...(provision ? { provision } : {}) }, 201)
  })

  // Remove a source from the manifest, and rm its local files when the resolved path is inside the folder.
  // A relative path like `./intent` is safe to wipe, the loader made it.
  // An absolute path outside the workspace keeps its files, returning a note instead.
  // We won't nuke a directory the user could plausibly own outside Braid.
  router.delete('/:workspaceId/sources/:sourceId', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const sourceId = SourceId.parse(context.req.param('sourceId'))
    const workspace = await deps.workspaceService.findById(workspaceId)
    const source = workspace.sources.find(entry => entry.id === sourceId)
    if (!source)
      throw new NotFoundError(`Source "${sourceId}" not found in workspace "${workspaceId}"`)

    const nextManifest = withSources(workspace.productManifest, workspace.sources.filter(entry => entry.id !== sourceId))
    deps.workspaceService.assertRequiredSourceRoles(new Workspace({ ...workspace.toData(), productManifest: nextManifest }))
    await updateProductManifest(workspace.rootPath, nextManifest)
    await commitConfigChange(deps, workspaceId, getUserId(context), `removed source ${source.name}`, sourceId)

    let filesRemoved = false
    if (source.kind === 'filesystem') {
      const resolved = isAbsolute(source.path) ? source.path : resolve(workspace.rootPath, source.path)
      if (isUnder(resolved, workspace.rootPath) && resolved !== workspace.rootPath) {
        await rm(resolved, { recursive: true, force: true })
        filesRemoved = true
      }
    }

    const updated = await reload(deps.workspaceService, workspace.rootPath)
    return context.json({ workspace: updated.toData(), filesRemoved })
  })

  // Edit a source's editable metadata, description for now.
  // Structural fields (id, kind, path, role) are immutable, to keep cross-references and on-disk layout stable.
  // A rename or loader-change flow would need its own migration story.
  router.patch('/:workspaceId/sources/:sourceId', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), zValidator('json', PatchSourceBodySchema), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const sourceId = SourceId.parse(context.req.param('sourceId'))
    const patch = context.req.valid('json')
    const workspace = await deps.workspaceService.findById(workspaceId)
    const existing = workspace.sources.find(entry => entry.id === sourceId)
    if (!existing)
      throw new NotFoundError(`Source "${sourceId}" not found in workspace "${workspaceId}"`)

    if (patch.sync !== undefined && (existing.kind !== 'filesystem' || !existing.loader))
      throw new ValidationError(`Source "${sourceId}" has no loader, so there is nothing to refresh on a schedule`)

    let patched: SourceDescriptor = existing
    if (patch.description !== undefined) {
      patched = patch.description === ''
        ? stripField(patched, 'description')
        : { ...patched, description: patch.description }
    }
    if (patch.sync !== undefined && patched.kind === 'filesystem')
      patched = patch.sync === null ? stripField(patched, 'sync') : { ...patched, sync: patch.sync }
    const nextManifest = withSources(workspace.productManifest, workspace.sources.map(s => (s.id === sourceId ? patched : s)))
    await updateProductManifest(workspace.rootPath, nextManifest)
    await commitConfigChange(deps, workspaceId, getUserId(context), `updated source ${existing.name}`, sourceId)
    const updated = await reload(deps.workspaceService, workspace.rootPath)
    // The loop only runs for workspaces with something to warm, so setting the first schedule is what starts it.
    if (patch.sync !== undefined && updated.isPollingEnabled())
      await deps.sourcePollingService.start(updated.id)
    return context.json({ workspace: updated.toData() })
  })

  // Edit an MCP server's editable metadata.
  // URL, transport, and headers stay editable via the workspace PATCH, which expects the whole mcpServers[] array.
  // This endpoint is only for the per-server description field, so Studio doesn't need to send the whole list.
  router.patch('/:workspaceId/mcpServers/:mcpServerId', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), zValidator('json', PatchMcpServerBodySchema), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const mcpServerId = McpServerId.parse(context.req.param('mcpServerId'))
    const patch = context.req.valid('json')
    const workspace = await deps.workspaceService.findById(workspaceId)
    const existing = workspace.productManifest.mcpServers.find(s => s.id === mcpServerId)
    if (!existing)
      throw new NotFoundError(`MCP server "${mcpServerId}" not found in workspace "${workspaceId}"`)

    const patched = patch.description === ''
      ? stripField(existing, 'description')
      : { ...existing, ...(patch.description !== undefined ? { description: patch.description } : {}) }
    const nextManifest: ProductManifest = {
      ...workspace.productManifest,
      mcpServers: workspace.productManifest.mcpServers.map(s => (s.id === mcpServerId ? patched : s)),
    }
    await updateProductManifest(workspace.rootPath, nextManifest)
    await commitConfigChange(deps, workspaceId, getUserId(context), `updated mcp server ${mcpServerId}`)
    const updated = await reload(deps.workspaceService, workspace.rootPath)
    return context.json({ workspace: updated.toData() })
  })

  // Freshness and failure state per source, so Studio can show a stale or failing mirror without opening each source,
  // and monitoring can alert on one that has not succeeded in a while.
  // Read-only, so any member sees it, matching the source-connection route.
  router.get('/:workspaceId/source-sync-states', workspaceIdMiddleware, wsAccess, async (context) => {
    const states = await deps.syncStateRepository.listByWorkspace(getWorkspaceId(context))
    return context.json({ states })
  })

  // Per-source sync.
  // Looks up the source's loader and invokes `sync`, or falls back to `provision` if the destination doesn't exist yet.
  router.post('/:workspaceId/sources/:sourceId/sync', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const sourceId = SourceId.parse(context.req.param('sourceId'))
    const workspace = await deps.workspaceService.findById(workspaceId)
    const report = await deps.sourceSyncService.syncNow(workspace, sourceId)
    return context.json(report)
  })

  // Update workspace-level manifest fields.
  // Renaming changes the WorkspaceId, derived from `manifest.name`,
  // so callers should re-fetch the workspace list after a rename.
  router.patch('/:workspaceId', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), zValidator('json', PatchWorkspaceBodySchema), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const patch = context.req.valid('json')
    const workspace = await deps.workspaceService.findById(workspaceId)
    const nextManifest: ProductManifest = {
      ...workspace.productManifest,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.ontologyId !== undefined ? { ontologyId: patch.ontologyId } : {}),
      ...(patch.storage !== undefined ? { storage: patch.storage } : {}),
      ...(patch.mcpServers !== undefined ? { mcpServers: patch.mcpServers } : {}),
      ...(patch.polling !== undefined ? { polling: patch.polling } : {}),
      ...(patch.autoJoinAs !== undefined
        ? patch.autoJoinAs === null ? { autoJoinAs: undefined } : { autoJoinAs: patch.autoJoinAs }
        : {}),
      ...(patch.language !== undefined
        ? patch.language === null ? { language: undefined } : { language: patch.language }
        : {}),
    }
    await updateProductManifest(workspace.rootPath, nextManifest)
    // Opening has to reach the colleagues already here,
    // or the setting would only ever apply to people who arrive after it.
    if (patch.autoJoinAs)
      await deps.backfillGuests?.(workspace.rootPath, patch.autoJoinAs)
    const renamed = patch.name !== undefined && patch.name !== workspace.productManifest.name
    await commitConfigChange(deps, workspaceId, getUserId(context), renamed ? `renamed to ${patch.name}` : 'updated workspace config')
    const updated = await reload(deps.workspaceService, workspace.rootPath)
    // Match the running loop to what was just saved.
    // A tick already re-reads the manifest, so turning it off would take effect anyway,
    // but turning it back on would otherwise wait for a restart.
    if (patch.polling !== undefined) {
      if (updated.isPollingEnabled())
        await deps.sourcePollingService.start(updated.id)
      else
        deps.sourcePollingService.stop(updated.id)
    }
    return context.json({
      workspace: updated.toData(),
      ...(renamed ? { renamed: true, previousId: workspace.id, newId: updated.id } : {}),
    })
  })

  // `purge=true` rm -rf's the folder.
  // Without it, discoverCanonicalWorkspaces re-registers on next boot.
  router.delete('/:workspaceId', workspaceIdMiddleware, wsAccess, requirePermission('workspace.write'), async (context) => {
    const workspaceId = getWorkspaceId(context)
    const purge = context.req.query('purge') === 'true'
    const workspace = await deps.workspaceService.findById(workspaceId)
    await deps.workspaceService.remove(workspace.rootPath)
    if (purge)
      await rm(workspace.rootPath, { recursive: true, force: true })
    return context.body(null, 204)
  })

  return router
}

interface ProvisionSummary {
  readonly sourceId: SourceId
  readonly changed: boolean
  readonly bytes?: number
  readonly fileCount?: number
  readonly revision?: string
  readonly notes?: readonly string[]
}

function withSources(manifest: ProductManifest, sources: readonly SourceDescriptor[]): ProductManifest {
  return { ...manifest, sources: [...sources] }
}

// Returns a copy of `entry` without the named optional field.
// Honours the explicit "clear" signal in PATCH bodies (description='').
function stripField<T extends Record<string, unknown>, K extends keyof T>(entry: T, field: K): T {
  const next = { ...entry }
  delete next[field]
  return next
}

async function reload(workspaceService: WorkspaceService, rootPath: AbsolutePath): Promise<Workspace> {
  workspaceService.invalidate(rootPath)
  const reloaded = await workspaceService.load(rootPath)
  await workspaceService.save(reloaded)
  return reloaded
}

// Idempotently stamp the caller as owner of a fresh workspace.
// If members[] already contains an owner, this is a no-op.
// That happens on a re-register, or when the migration already touched it.
async function ensureCallerOwner(
  registry: WorkspaceRegistryFile | undefined,
  rootPath: AbsolutePath,
  userId: ReturnType<typeof getUserId>,
): Promise<void> {
  if (!registry)
    return
  const members = await registry.listMembers(rootPath)
  if (members.length > 0)
    return
  await registry.addMember(rootPath, {
    userId,
    role: 'owner',
    joinedAt: new Date().toISOString() as Timestamp,
  })
}
