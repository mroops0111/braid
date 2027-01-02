import type {
  AgentCredentialStore,
  BatchPlanRepository,
  ClarificationRepository,
  Clock,
  Embedder,
  EmbeddingRepository,
  ModelRepository,
  ModelSerializer,
  ProposalDraftRepository,
  ProposalRepository,
  ReactorCycleRepository,
  RunRepository,
  SessionShareRepository,
  SkillRegistry,
  SkillRunner,
  SourceSyncStateRepository,
  SourceUnitDigest,
  SourceUnitObservationRepository,
  UnitLinkReader,
  UnitLister,
  UserDirectory,
  ViewRepository,
  WorkspaceBootstrapService,
  WorkspaceEventBus,
  WorkspaceHistory,
  WorkspaceRepository,
} from '@braidhq/core'
import type { AbsolutePath, OntologyId, WorkspaceId } from '@braidhq/schema'
import type { AuthMode } from './authMode.js'
import type { AgentCredentialBroker } from './infrastructure/agent/AgentCredentialBroker.js'
import type { AccessTokenVerifier } from './infrastructure/auth/AccessTokenVerifier.js'
import type { InitialRolePolicy } from './infrastructure/auth/InitialRolePolicy.js'
import type { LoginProvider } from './infrastructure/auth/LoginProvider.js'
import type { SessionStore } from './infrastructure/auth/SessionStore.js'
import type { McpGatewayProcess } from './infrastructure/mcp/McpGatewayProcess.js'
import type { McpGatewayResolution } from './infrastructure/mcp/mcpGatewaySettings.js'
import type { GitHubOAuth } from './infrastructure/oauth/GitHubOAuth.js'
import type { GoogleOAuth } from './infrastructure/oauth/GoogleOAuth.js'
import type { SecretStore } from './infrastructure/secrets/SecretStore.js'
import type { RunOutputGate } from './infrastructure/skill/RunOutputGate.js'
import type { UserRegistryFile } from './infrastructure/users/UserRegistryFile.js'
import type { WorkspaceRegistryFile } from './infrastructure/workspace/WorkspaceRegistryFile.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  BatchService,
  CoverageProjection,
  createLogger,
  EmbeddingService,
  HistoryService,
  HITLService,
  MergeSuggestionService,
  ModelService,
  ModelValidationService,
  PluginRegistry,
  ProposalDraftService,
  ReactorService,
  SourceLoaderRunner,
  SourcePollingService,
  SourceSyncService,
  SourceUnitObservationService,
  startEmbeddingReindexer,
  SystemClock,
  SystemScheduler,
  TaskCoalescer,
  UnitNetworkProjection,
  ViewService,
  WorkspaceLock,
  WorkspaceService,
  WritingStyleService,
} from '@braidhq/core'
import {
  InMemoryClarificationRepository,
  InMemoryModelRepository,
  InMemoryProposalDraftRepository,
  InMemoryProposalRepository,
  InMemoryReactorCycleRepository,
  InMemorySourceSyncStateRepository,
  InMemorySourceUnitObservationRepository,
  InMemoryWorkspaceEventBus,
  InMemoryWorkspaceRepository,
  NoopRunRepository,
  NoopSessionShareRepository,
} from '@braidhq/core/in-memory'
import { localTrust } from './authMode.js'

/**
 * The assembled application, what routes and middleware consume.
 * A required field is always present.
 * An optional field is a capability slot, absent under in-memory or test wiring, filled by `composeFsApp`.
 */
export interface AppDependencies {
  outputGate?: RunOutputGate
  // Core services, always present.
  workspaceService: WorkspaceService
  hitlService: HITLService
  proposalDraftService: ProposalDraftService
  mergeSuggestionService: MergeSuggestionService
  modelService: ModelService
  modelValidationService: ModelValidationService
  sourceLoaderRunner: SourceLoaderRunner
  /**
   * The entry point every sync trigger uses.
   * Calling the runner directly skips the lock, and leaves the sync-state store untouched.
   */
  sourceSyncService: SourceSyncService
  sourcePollingService: SourcePollingService
  syncStateRepository: SourceSyncStateRepository
  isWorkspaceBusy?: (workspaceId: WorkspaceId) => boolean
  sourceUnitObservationService: SourceUnitObservationService

  // Capability services, each built only when its dependencies are wired.
  historyService?: HistoryService
  batchService?: BatchService
  embeddingService?: EmbeddingService
  /** Verifiers the auth middleware tries after the session store. */
  accessTokenVerifiers?: readonly AccessTokenVerifier[]
  /** Named in the protected resource metadata, absent when none is trusted. */
  oidcIssuer?: string
  /**
   * The read-only MCP endpoint, absent unless the deployment asked for one.
   *
   * Built here but started by `startServer`, which owns the lifecycle it shares with the socket,
   * so a composed app in a test spawns nothing.
   */
  mcpGateway?: McpGatewayProcess
  /**
   * Where the MCP gateway listens on loopback.
   *
   * Present with `mcpGateway`, separate from it because the forwarding router needs an address, not the process.
   */
  mcpGatewayUrl?: string
  /**
   * How this deployment resolved the endpoint at boot.
   *
   * Separate from `mcpGatewayUrl`, which only exists once there is one to forward to.
   * Studio needs the cases where there is not, and why.
   */
  mcpResolution?: McpGatewayResolution
  /**
   * Where a person's own agent credential lives, and what lends it to a run.
   *
   * Both absent where the deployment supplied no `BRAID_SECRET_KEY`,
   * since storing a credential without one means storing it in the clear.
   */
  agentCredentialStore?: AgentCredentialStore
  agentCredentialBroker?: AgentCredentialBroker
  /** The API the broker stands in front of. Overridden in tests. */
  agentUpstreamUrl?: string
  /**
   * The one browser sign-in this deployment offers.
   *
   * Always the authorization server, so who may sign in is decided there.
   */
  loginProviders?: readonly LoginProvider[]
  /**
   * This deployment's public API address.
   *
   * The resource a token is issued for, which is the API rather than the UI,
   * since that is what a token is presented to.
   */
  apiUrl?: string
  /** Runs the active ontology's per-unit skill on intent-source diffs. */
  reactorService?: ReactorService

  // Repositories, in-memory by default, fs-backed via `composeFsApp`.
  modelRepository: ModelRepository
  workspaceRepository: WorkspaceRepository
  proposalRepository: ProposalRepository
  clarificationRepository: ClarificationRepository
  runRepository: RunRepository
  sessionShareRepository: SessionShareRepository
  /** Always wired, the Activity page renders an empty list before any cycle. */
  reactorCycleRepository: ReactorCycleRepository
  /**
   * Reads every source document against the model.
   * Absent without a unit lister, which is the only way to know what documents there are.
   */
  coverageProjection?: CoverageProjection
  /** How the units relate. Absent without a unit lister, for the same reason coverage is. */
  unitNetworkProjection?: UnitNetworkProjection

  // Source-unit extraction, the filesystem walk and content digest, threaded into the source-unit-states diff endpoint.
  unitLister?: UnitLister
  sourceUnitDigest?: SourceUnitDigest

  // Skills, the registry and the subprocess runner.
  skillRegistry: SkillRegistry | undefined
  skillRunner: SkillRunner | undefined

  // Documents, the projection and the forms that write it out.
  // Absent without a runner, since nothing could write one.
  viewService?: ViewService
  viewRepository?: ViewRepository

  // Infrastructure singletons.
  eventBus: WorkspaceEventBus
  pluginRegistry: PluginRegistry
  clock: Clock

  /**
   * Workspace scaffolding.
   * `POST /workspaces/scaffold { name }` resolves to `<workspacesRoot>/<name>`.
   */
  workspacesRoot: AbsolutePath
  /**
   * What a scaffold writes when its manifest names no ontology.
   * Absent when the registry holds no ontology or more than one, then the manifest schema's own default applies.
   */
  defaultOntologyId?: OntologyId
  bootstrap?: WorkspaceBootstrapService

  /**
   * Identity and auth, the multi-user axis.
   * Local trust carries a default principal, so unauthenticated requests pass through as that user.
   * Authenticated mode carries none, so a Bearer token is enforced.
   */
  authMode: AuthMode
  // Each absent field drops its surface, no `userRegistry` unmounts `/users`,
  // no `sessionStore` with `initialRolePolicy` unmounts `/auth/*`,
  // no `workspaceRegistry` unmounts member-gating and the members routes.
  userRegistry?: UserRegistryFile
  workspaceRegistry?: WorkspaceRegistryFile
  sessionStore?: SessionStore
  initialRolePolicy?: InitialRolePolicy
  /** OAuth secret storage, file-based, pluggable for hosted deployments. */
  secretStore?: SecretStore
  /** Google client for the Drive source, undefined when its env is unset, then `/oauth/google/*` respond 503. */
  googleOAuth?: GoogleOAuth
  /** GitHub App client, undefined when its env is unset, then `/oauth/github/*` respond 503. */
  githubOAuth?: GitHubOAuth
  /** Where the OAuth callback redirects with `#token=...`, defaults to the Vite dev origin. */
  studioUrl?: string
  /**
   * Directory holding Studio's built files, in the sense nginx means by root.
   * Present makes this server serve the UI as well as the API,
   * which keeps a deployment to one origin and so out of CORS entirely.
   */
  studioRoot?: string
  /**
   * Origins allowed to call this API from a browser, and the only ones besides Studio's own that sign-in returns a
   * session to. Absent leaves the dev defaults, which is what a local install wants.
   */
  corsOrigins?: readonly string[]
}

/**
 * Every field is optional, an unset one falls to an in-memory default.
 * `composeFsApp` passes the fs, git, and vendor adapters through here.
 */
export interface ComposeOptions {
  /**
   * Holds a run to one outcome, a question or a proposal.
   * Wired where skills run, absent in a composition that has none.
   */
  readonly outputGate?: RunOutputGate
  /**
   * Credentials this composition accepts, beyond the sessions Braid issues.
   * A running skill's own token is one,
   * so what a run creates is attributed from the request, rather than from a field it had to fill in.
   */
  readonly accessTokenVerifiers?: readonly AccessTokenVerifier[]
  /** Infrastructure singletons. */
  clock?: Clock
  /** The same instance wired into `SubprocessSkillRunner`, so event-bus subscribers see runner events. */
  eventBus?: WorkspaceEventBus
  pluginRegistry?: PluginRegistry

  // Repositories.
  modelRepository?: ModelRepository
  workspaceRepository?: WorkspaceRepository
  proposalRepository?: ProposalRepository
  proposalDraftRepository?: ProposalDraftRepository
  clarificationRepository?: ClarificationRepository
  runRepository?: RunRepository
  sessionShareRepository?: SessionShareRepository
  // Swapped fs-backed by `composeFsApp`, so records survive restart.
  reactorCycleRepository?: ReactorCycleRepository
  sourceUnitObservationRepository?: SourceUnitObservationRepository
  sourceSyncStateRepository?: SourceSyncStateRepository
  batchPlanRepository?: BatchPlanRepository
  // Semantic search.
  // Absent when a deployment configures no embedding backend, which leaves every other capability untouched.
  embeddingRepository?: EmbeddingRepository
  embedder?: Embedder
  /** Whether a skill run currently holds a workspace's sources. */
  isWorkspaceBusy?: (workspaceId: WorkspaceId) => boolean

  // Source-unit extraction.
  // Without a real digest the observation service falls back,
  // to a no-op stub that throws, fine unless a batch or reactor runs.
  unitLister?: UnitLister
  sourceUnitDigest?: SourceUnitDigest
  /** Reads which units name which, through each source's loader. Absent, the unit network carries no explicit links. */
  unitLinkReader?: UnitLinkReader
  /**
   * Yields the caller token the reactor's autonomous runs act under.
   * Absent means the reactor runs tokenless, falling back to the default principal.
   */
  reactorToken?: () => Promise<string | undefined>

  // Skills.
  skillRegistry?: SkillRegistry
  skillRunner?: SkillRunner
  /**
   * The writing style descriptions are checked against.
   * Absent, braid's own form checks still run, with no subedit behind them.
   */
  writingStyle?: WritingStyleService

  /** Where written documents and the material behind them are kept. */
  viewRepository?: ViewRepository

  // History and git authorship, both required together, HITL skips git hooks when absent.
  history?: WorkspaceHistory
  modelSerializer?: ModelSerializer
  bootstrap?: WorkspaceBootstrapService
  /** Read-only user lookup, snapshots displayName and email into the git author. */
  userDirectory?: UserDirectory

  /** Identity and scaffolding. */
  authMode?: AuthMode
  /** Scaffold parent, `<braidHome>/workspaces` in `composeFsApp`. */
  workspacesRoot?: AbsolutePath
  /**
   * Overrides the sole-registered-ontology derivation below.
   * A build registering several ontologies names its scaffold default here.
   */
  defaultOntologyId?: OntologyId
}

export function composeApp(options: ComposeOptions = {}): AppDependencies {
  const clock = options.clock ?? new SystemClock()
  const proposalRepository = options.proposalRepository ?? new InMemoryProposalRepository()
  // Hoisted because three consumers read it, and a second Noop instance would be a second empty history.
  const runRepository = options.runRepository ?? new NoopRunRepository()
  const sessionShareRepository = options.sessionShareRepository ?? new NoopSessionShareRepository()
  const clarificationRepository = options.clarificationRepository ?? new InMemoryClarificationRepository()
  const modelRepository = options.modelRepository ?? new InMemoryModelRepository()
  const workspaceRepository = options.workspaceRepository ?? new InMemoryWorkspaceRepository()
  const pluginRegistry = options.pluginRegistry ?? new PluginRegistry()
  // A build registering exactly one ontology has no ambiguity to resolve,
  // so a scaffold that names none gets that one rather than a hardwired id.
  const ontologies = pluginRegistry.ontologies()
  const defaultOntologyId = options.defaultOntologyId
    ?? (ontologies.length === 1 ? ontologies[0]?.ontologyId : undefined)

  const eventBus = options.eventBus ?? new InMemoryWorkspaceEventBus()
  const workspaceService = new WorkspaceService({ workspaceRepository, pluginRegistry })
  const modelService = new ModelService({ modelRepository })
  // Started here rather than per route,
  // so any future path that mutates the graph reindexes, without its author having to know this exists.
  const embeddingService = options.embedder && options.embeddingRepository
    ? new EmbeddingService({
      modelRepository,
      embeddingRepository: options.embeddingRepository,
      embedder: options.embedder,
      clock,
      eventBus,
    })
    : undefined
  if (embeddingService) {
    startEmbeddingReindexer({
      eventBus,
      embeddingService,
      onError: (workspaceId: WorkspaceId, error: unknown) =>
        createLogger('embedding').warn({ workspaceId, err: String(error) }, 'reindex failed'),
    })
  }
  const writingStyle = options.writingStyle ?? new WritingStyleService({ pluginRegistry })
  const modelValidationService = new ModelValidationService({ pluginRegistry, writingStyle })
  const sourceLoaderRunner = new SourceLoaderRunner({ pluginRegistry, clock, eventBus })
  const syncStateRepository = options.sourceSyncStateRepository ?? new InMemorySourceSyncStateRepository()
  const sourceSyncService = new SourceSyncService({
    sourceLoaderRunner,
    syncStateRepository,
    coalescer: new TaskCoalescer(),
    clock,
    logger: createLogger('source-sync'),
  })
  const sourcePollingService = new SourcePollingService({
    sourceSyncService,
    workspaceService,
    scheduler: new SystemScheduler(),
    clock,
    logger: createLogger('source-polling'),
    ...(options.isWorkspaceBusy ? { isWorkspaceBusy: options.isWorkspaceBusy } : {}),
  })
  // Shared lock domain so HITL mutations and history restore exclude each other.
  const workspaceLock = new WorkspaceLock()
  const sourceUnitDigest = options.sourceUnitDigest ?? new FailingSourceUnitDigest()
  const sourceUnitObservationRepository = options.sourceUnitObservationRepository ?? new InMemorySourceUnitObservationRepository()
  const sourceUnitObservationService = new SourceUnitObservationService({
    repository: sourceUnitObservationRepository,
    digest: sourceUnitDigest,
    workspaceService,
    clock,
  })

  const hitlService = new HITLService({
    proposalRepository,
    clarificationRepository,
    modelRepository,
    modelValidationService,
    workspaceService,
    clock,
    eventBus,
    workspaceLock,
    // All three needed to stamp which documents a proposal came from, and at which version,
    // so coverage is a fact the server watched rather than one it was told.
    runRepository,
    ...(options.unitLister ? { unitLister: options.unitLister } : {}),
    ...(sourceUnitDigest instanceof FailingSourceUnitDigest ? {} : { sourceUnitDigest }),
    ...(options.history ? { history: options.history } : {}),
    ...(options.modelSerializer ? { modelSerializer: options.modelSerializer } : {}),
    ...(options.userDirectory ? { userDirectory: options.userDirectory } : {}),
    ...(options.skillRegistry ? { skillRegistry: options.skillRegistry } : {}),
  })
  const proposalDraftService = new ProposalDraftService({
    hitlService,
    // Drafts are short-lived work in progress, and no durable store exists for them yet, so a composition keeps them in memory unless it brings one.
    draftRepository: options.proposalDraftRepository ?? new InMemoryProposalDraftRepository(),
    modelRepository,
    modelValidationService,
    workspaceService,
    writingStyle,
    ...(options.history ? { history: options.history } : {}),
  })

  const mergeSuggestionService = new MergeSuggestionService({
    hitlService,
    pluginRegistry,
    workspaceService,
    runRepository,
    ...(options.skillRunner ? { skillRunner: options.skillRunner } : {}),
  })

  const historyService = options.history && options.bootstrap
    ? new HistoryService({
      history: options.history,
      workspaceService,
      workspaceLock,
      bootstrap: options.bootstrap,
      runRepository,
      ...(options.skillRunner ? { skillRunner: options.skillRunner } : {}),
      ...(options.userDirectory ? { userDirectory: options.userDirectory } : {}),
      eventBus,
      clock,
    })
    : undefined

  // Batch needs SkillRunner, HistoryService, BatchPlanRepository, and a lister.
  // Without them there is no batch surface.
  const batchService = historyService && options.skillRunner && options.batchPlanRepository && options.unitLister
    ? new BatchService({
      workspaceService,
      skillRunner: options.skillRunner,
      proposalRepository,
      clarificationRepository,
      historyService,
      hitlService,
      batchPlanRepository: options.batchPlanRepository,
      unitLister: options.unitLister,
      pluginRegistry,
      eventBus,
      workspaceLock,
      clock,
      sourceUnitObservationService,
    })
    : undefined

  // Reactor shares Batch's dependency footprint of skillRunner, unitLister,
  // and sourceUnitObservationService, plus the event bus.
  // The service stays inert until something calls `start(workspaceId)`.
  // `composeFsApp` drives start on workspaces, whose ProductManifest.reactor.enabled is true.
  const reactorCycleRepository: ReactorCycleRepository
    = options.reactorCycleRepository ?? new InMemoryReactorCycleRepository()
  // Always wired.
  // It only reads, so a deployment missing one of the three sources shows fewer jobs,
  // rather than failing to show the board.
  const coverageProjection = options.unitLister && options.skillRegistry
    ? new CoverageProjection({
      unitLister: options.unitLister,
      sourceUnitObservationRepository,
      proposalRepository,
      clarificationRepository,
      runRepository,
      modelRepository,
      skillRegistry: options.skillRegistry,
      ...(options.skillRunner ? { skillRunner: options.skillRunner } : {}),
    })
    : undefined
  const unitNetworkProjection = options.unitLister
    ? new UnitNetworkProjection({
      unitLister: options.unitLister,
      modelRepository,
      pluginRegistry,
      ...(options.unitLinkReader ? { unitLinkReader: options.unitLinkReader } : {}),
    })
    : undefined
  const reactorService = options.skillRunner && options.unitLister && sourceUnitDigest && !(sourceUnitDigest instanceof FailingSourceUnitDigest)
    ? new ReactorService({
      eventBus,
      workspaceService,
      pluginRegistry,
      skillRunner: options.skillRunner,
      sourceUnitObservationService,
      unitLister: options.unitLister,
      ...(options.reactorToken ? { reactorToken: options.reactorToken } : {}),
      digest: sourceUnitDigest,
      reactorCycleRepository,
      clock,
      logger: createLogger('reactor'),
      scheduler: new SystemScheduler(),
    })
    : undefined

  // Documents need a runner to write them and somewhere to keep them,
  // so a composition without either offers no document surface at all,
  // rather than one that lists an empty shelf nothing can fill.
  const viewService = options.skillRunner && options.viewRepository
    ? new ViewService({
      pluginRegistry,
      workspaceService,
      modelService,
      viewRepository: options.viewRepository,
      skillRunner: options.skillRunner,
      runRepository,
      environment: process.env,
    })
    : undefined

  return {
    workspaceService,
    hitlService,
    proposalDraftService,
    mergeSuggestionService,
    ...(viewService ? { viewService } : {}),
    ...(options.viewRepository ? { viewRepository: options.viewRepository } : {}),
    ...(historyService ? { historyService } : {}),
    ...(batchService ? { batchService } : {}),
    ...(embeddingService ? { embeddingService } : {}),
    ...(reactorService ? { reactorService } : {}),
    reactorCycleRepository,
    ...(coverageProjection ? { coverageProjection } : {}),
    ...(unitNetworkProjection ? { unitNetworkProjection } : {}),
    ...(options.unitLister ? { unitLister: options.unitLister } : {}),
    ...(options.sourceUnitDigest ? { sourceUnitDigest: options.sourceUnitDigest } : {}),
    ...(options.bootstrap ? { bootstrap: options.bootstrap } : {}),
    sourceUnitObservationService,
    modelService,
    modelValidationService,
    sourceLoaderRunner,
    sourceSyncService,
    sourcePollingService,
    syncStateRepository,
    ...(options.isWorkspaceBusy ? { isWorkspaceBusy: options.isWorkspaceBusy } : {}),
    eventBus,
    pluginRegistry,
    proposalRepository,
    clarificationRepository,
    modelRepository,
    workspaceRepository,
    skillRegistry: options.skillRegistry,
    skillRunner: options.skillRunner,
    ...(options.accessTokenVerifiers ? { accessTokenVerifiers: options.accessTokenVerifiers } : {}),
    ...(options.outputGate ? { outputGate: options.outputGate } : {}),
    runRepository,
    sessionShareRepository,
    workspacesRoot: options.workspacesRoot ?? (join(tmpdir(), 'braid-workspaces') as AbsolutePath),
    ...(defaultOntologyId ? { defaultOntologyId } : {}),
    // `composeApp` is the test and in-memory composition entry.
    // It defaults to local trust, the local-user fallback, so a test that wires a sessionStore still resolves a caller.
    authMode: options.authMode ?? localTrust,
    clock,
  }
}

// Default `SourceUnitDigest` for in-memory `composeApp()` callers. Any call throws.
// Production must wire a real impl via `composeFsApp` or pass one explicitly.
// Tests that don't exercise observations stay happy, because the digest is never reached.
class FailingSourceUnitDigest implements SourceUnitDigest {
  async computeSha(): Promise<never> {
    throw new Error(
      'SourceUnitDigest is not wired. Pass `sourceUnitDigest` to composeApp() (composeFsApp does this automatically).',
    )
  }
}
