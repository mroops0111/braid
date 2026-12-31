import { z } from 'zod'
import { AbsolutePath, OntologyId, SkillId, Timestamp, UserId, WorkspaceId } from './common.js'
import { Locale } from './locale.js'
import { McpServerConfig } from './mcp.js'
import { ReactorConfig } from './reactor.js'
import { WorkspacePollingConfig } from './source-sync.js'
import { SourceDescriptor } from './source.js'
import { StorageDescriptor } from './storage.js'

/**
 * owner: settings + members. maintainer: HITL gate + skills. guest: read-only by default. admin is deliberately absent.
 * Server-wide Admin lives on User.serverRole.
 */
export const WorkspaceRole = z.enum(['owner', 'maintainer', 'guest'])
export type WorkspaceRole = z.infer<typeof WorkspaceRole>

/** Per-member skill override, where allow opens, deny closes, and absent inherits the manifest. */
export const SkillPermission = z.enum(['allow', 'deny'])
export type SkillPermission = z.infer<typeof SkillPermission>

export const WorkspaceMember = z.object({
  userId: UserId,
  role: WorkspaceRole,
  joinedAt: Timestamp,
  skillOverrides: z.record(SkillId, SkillPermission).optional(),
})
export type WorkspaceMember = z.infer<typeof WorkspaceMember>

export const ProductManifest = z.object({
  name: z.string().min(1),
  /**
   * The role anyone who can sign in takes here without being invited.
   *
   * The server already decides who may sign in at all, so this only says whether the workspace takes them.
   * Absent, which is the default, admits nobody.
   *
   * A literal rather than the role enum, because signing in must not hand out write access.
   * Widening it later is a change someone has to make on purpose, rather than a value an owner can already reach for.
   */
  autoJoinAs: z.literal('guest').optional(),
  version: z.string().default('0.0.0'),
  description: z.string().optional(),
  ontologyId: OntologyId.default('ddd' as OntologyId),
  /**
   * The language the workspace writes for people in, such as its descriptions, questions, and answers.
   *
   * Absent, runs are told nothing and write as they always have.
   * Skill instructions, ids, and code identifiers stay as they are whatever it names.
   * Limited to the locales Studio ships, since an ontology's description headings are written only in those.
   */
  language: Locale.optional(),
  sources: z.array(SourceDescriptor).default([]),
  mcpServers: z.array(McpServerConfig).default([]),
  storage: StorageDescriptor,
  reactor: ReactorConfig.optional(),
  polling: WorkspacePollingConfig.optional(),
})
export type ProductManifest = z.infer<typeof ProductManifest>

/**
 * `.extend` strips the defaults, zod 4 keeps defaults through `.partial()`.
 * A patch must leave absent fields absent, not reset them to their defaults.
 */
export const ProductManifestUpdate = ProductManifest.partial().extend({
  version: z.string().optional(),
  ontologyId: OntologyId.optional(),
  sources: z.array(SourceDescriptor).optional(),
  mcpServers: z.array(McpServerConfig).optional(),
})
export type ProductManifestUpdate = z.infer<typeof ProductManifestUpdate>

/** Scaffold subset, where the user gives name, sources, and mcpServers, and the server defaults the rest. */
export const ProductManifestCreate = z.object({
  name: z.string().min(1),
  version: z.string().optional(),
  description: z.string().optional(),
  ontologyId: OntologyId.optional(),
  sources: z.array(SourceDescriptor).default([]),
  mcpServers: z.array(McpServerConfig).default([]),
  storage: StorageDescriptor.optional(),
})
export type ProductManifestCreate = z.infer<typeof ProductManifestCreate>

export const Workspace = z.object({
  id: WorkspaceId,
  rootPath: AbsolutePath,
  productManifest: ProductManifest,
})
export type Workspace = z.infer<typeof Workspace>
