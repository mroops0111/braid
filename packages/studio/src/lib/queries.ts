import type { CommitMeta, DocumentGroup, InboxItem, InboxResponse, ReactorCycle, ReactorCycleId, SessionGroup, UnitNetwork, UnitNetworkUnit, UnitRelation } from '@braidhq/schema'
import type { InboxTab } from './inboxItems'
import { MAX_PAGE_SIZE, unitRelations } from '@braidhq/schema'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from './api'
import { usePagedList } from './pagedList'

export const queryKeys = {
  users: () => ['users'] as const,
  me: () => ['users', 'me'] as const,
  adminInvites: () => ['admin', 'invites'] as const,
  adminUsers: () => ['admin', 'users'] as const,
  mcpEndpoint: () => ['mcp-endpoint'] as const,
  agentCredential: (kind: string) => ['agent-credential', kind] as const,
  workspaces: () => ['workspaces'] as const,
  sourceLoaders: () => ['source-loaders'] as const,
  agents: () => ['agents'] as const,
  workspaceMembers: (workspaceId: string) => ['workspaces', workspaceId, 'members'] as const,
  workspaceDetail: (workspaceId: string) => ['workspaces', workspaceId, 'detail'] as const,
  skills: (workspaceId: string) => ['workspaces', workspaceId, 'skills'] as const,
  modelSnapshot: (workspaceId: string) => ['workspaces', workspaceId, 'model', 'snapshot'] as const,
  ontology: (workspaceId: string) => ['workspaces', workspaceId, 'ontology'] as const,
  nodes: (workspaceId: string) => ['workspaces', workspaceId, 'nodes'] as const,
  edges: (workspaceId: string) => ['workspaces', workspaceId, 'edges'] as const,
  inbox: (workspaceId: string) => ['workspaces', workspaceId, 'inbox'] as const,
  inboxPages: (workspaceId: string, tab: InboxTab, scope: 'all' | 'mine') => ['workspaces', workspaceId, 'inbox', 'pages', tab, scope] as const,
  /** Every proposal query in the workspace, for invalidating them all by prefix. */
  proposals: (workspaceId: string) => ['workspaces', workspaceId, 'proposals'] as const,
  proposalsByStatus: (workspaceId: string, status: string) => ['workspaces', workspaceId, 'proposals', 'status', status] as const,
  proposalCount: (workspaceId: string, status: string) => [...queryKeys.proposalsByStatus(workspaceId, status), 'count'] as const,
  runPendingProposals: (workspaceId: string, runId: string) => [...queryKeys.proposalsByStatus(workspaceId, 'pending'), 'run', runId] as const,
  proposalDetail: (workspaceId: string, proposalId: string) => ['workspaces', workspaceId, 'proposals', 'detail', proposalId] as const,
  proposalValidation: (workspaceId: string, proposalId: string) => ['workspaces', workspaceId, 'proposals', 'detail', proposalId, 'validate'] as const,
  proposalMerge: (workspaceId: string, proposalId: string) => ['workspaces', workspaceId, 'proposals', 'detail', proposalId, 'merge'] as const,
  clarifications: (workspaceId: string) => ['workspaces', workspaceId, 'clarifications'] as const,
  clarificationsByStatus: (workspaceId: string, status: string) => ['workspaces', workspaceId, 'clarifications', 'status', status] as const,
  clarificationCount: (workspaceId: string, status: string) => [...queryKeys.clarificationsByStatus(workspaceId, status), 'count'] as const,
  clarificationDetail: (workspaceId: string, clarificationId: string) => ['workspaces', workspaceId, 'clarifications', 'detail', clarificationId] as const,
  runs: (workspaceId: string) => ['workspaces', workspaceId, 'runs'] as const,
  conversationPages: (workspaceId: string, skillId: string, query: string) => ['workspaces', workspaceId, 'runs', 'conversations', 'pages', skillId, query] as const,
  conversationDetail: (workspaceId: string, groupId: string) => ['workspaces', workspaceId, 'runs', 'conversations', 'detail', groupId] as const,
  coverage: (workspaceId: string) => ['workspaces', workspaceId, 'coverage'] as const,
  unitNetwork: (workspaceId: string) => ['workspaces', workspaceId, 'unit-network'] as const,
  nodeSearch: (workspaceId: string, query: string) => ['nodeSearch', workspaceId, query] as const,
  embeddingCoverage: (workspaceId: string) => ['workspaces', workspaceId, 'embeddings'] as const,
  sessionShares: (workspaceId: string) => ['workspaces', workspaceId, 'runs', 'shares'] as const,
  history: (workspaceId: string) => ['workspaces', workspaceId, 'history'] as const,
  historyPages: (workspaceId: string) => ['workspaces', workspaceId, 'history', 'pages'] as const,
  historyCommit: (workspaceId: string, sha: string) => ['workspaces', workspaceId, 'history', 'detail', sha] as const,
  historyModelDiff: (workspaceId: string, fromSha: string, toSha: string) =>
    ['workspaces', workspaceId, 'history', 'graph-diff', fromSha, toSha] as const,
  historyTags: (workspaceId: string) => ['workspaces', workspaceId, 'history', 'tags'] as const,
  batch: (workspaceId: string) => ['workspaces', workspaceId, 'batch'] as const,
  viewKinds: () => ['view-kinds'] as const,
  views: (workspaceId: string) => ['workspaces', workspaceId, 'views'] as const,
  viewDetail: (workspaceId: string, path: string) => ['workspaces', workspaceId, 'views', 'detail', path] as const,
  documentPages: (workspaceId: string, query: string) => ['workspaces', workspaceId, 'views', 'documents', 'pages', query] as const,
  /** Every reactor pass query in the workspace, for invalidating them all by prefix. */
  reactorCycles: (workspaceId: string) => ['reactor-cycles', workspaceId] as const,
  reactorCyclesLatest: (workspaceId: string) => ['reactor-cycles', workspaceId, 'latest'] as const,
  reactorCyclePages: (workspaceId: string) => ['reactor-cycles', workspaceId, 'pages'] as const,
  reactorCycleDetail: (workspaceId: string, cycleId: string) => ['reactor-cycles', workspaceId, 'detail', cycleId] as const,
  ontologies: () => ['ontologies'] as const,
  /** The key a query holds while the id it reads is missing, which keeps it apart from every real one and never runs. */
  idle: (name: string) => ['idle', name] as const,
}

export function useUsers() {
  return useQuery({ queryKey: queryKeys.users(), queryFn: () => api.listUsers() })
}

export function useMe() {
  return useQuery({
    queryKey: queryKeys.me(),
    queryFn: () => api.getMe(),
    // A server that answered is not asked again: a rejected token or an unknown identity will not change on retry.
    retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 3,
  })
}

export function useAdminInvites(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.adminInvites(),
    queryFn: () => api.listInvites(),
    enabled,
  })
}

export function useAdminUsers(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.adminUsers(),
    queryFn: () => api.adminListUsers(),
    enabled,
  })
}

export function useMcpEndpoint() {
  return useQuery({
    queryKey: queryKeys.mcpEndpoint(),
    queryFn: () => api.mcpEndpoint(),
    // The gateway is supervised and restarts, so a stale `unreachable` would outlive the gap it described.
    refetchInterval: 30_000,
  })
}

export function useAgentCredential(agentKind: string) {
  return useQuery({
    queryKey: queryKeys.agentCredential(agentKind),
    queryFn: () => api.getAgentCredential(agentKind),
    // A deployment that stores no credentials answers 404,
    // which is a configuration fact rather than a failure worth retrying.
    retry: false,
  })
}

export function useAgents() {
  return useQuery({
    queryKey: queryKeys.agents(),
    queryFn: () => api.listAgents(),
  })
}

export function useWorkspaceMembers(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.workspaceMembers(workspaceId) : queryKeys.idle('workspace-members'),
    queryFn: () => api.listWorkspaceMembers(workspaceId!),
    enabled: !!workspaceId,
  })
}

export function useWorkspaces() {
  return useQuery({ queryKey: queryKeys.workspaces(), queryFn: () => api.listWorkspaces() })
}

/**
 * Source-loader plugins registered on the active server.
 * Reflects whatever `composeFsApp` registered plus any extras the host passed in,
 * updates automatically when a new plugin ships without Studio code changes.
 */
export function useSourceLoaders() {
  return useQuery({
    queryKey: queryKeys.sourceLoaders(),
    queryFn: () => api.listSourceLoaders(),
    // Server-level static data. Refetch only on tab focus, not on every mount.
    staleTime: 5 * 60 * 1000,
  })
}

export function useSkills(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.skills(workspaceId) : queryKeys.idle('skills'),
    queryFn: () => api.listSkills(workspaceId!),
    enabled: !!workspaceId,
  })
}

export function useModelSnapshot(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.modelSnapshot(workspaceId) : queryKeys.idle('model-snapshot'),
    queryFn: () => api.modelSnapshot(workspaceId!),
    enabled: !!workspaceId,
  })
}

/**
 * Ranked node results for a query.
 *
 * Disabled below two characters, since a single character ranks the whole graph and costs a model call to do it.
 * Results are kept briefly, so moving back through a term the reader already typed does not re-query.
 */
export function useEmbeddingCoverage(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.embeddingCoverage(workspaceId) : queryKeys.idle('embedding-coverage'),
    queryFn: () => api.getEmbeddingCoverage(workspaceId!),
    enabled: !!workspaceId,
  })
}

export function useNodeSearch(workspaceId: string | undefined, query: string) {
  const trimmed = query.trim()
  return useQuery({
    queryKey: workspaceId ? queryKeys.nodeSearch(workspaceId, trimmed) : queryKeys.idle('node-search'),
    queryFn: () => api.searchNodes(workspaceId!, trimmed),
    enabled: !!workspaceId && trimmed.length >= 2,
    staleTime: 30_000,
  })
}

export function useRuns(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.runs(workspaceId) : queryKeys.idle('runs'),
    queryFn: () => api.listRuns(workspaceId!),
    enabled: !!workspaceId,
  })
}

/** One skill's conversations, a page at a time, matched on the server against `query`. */
export function useConversations(workspaceId: string, skillId: string | undefined, query: string) {
  return usePagedList<SessionGroup>({
    queryKey: skillId !== undefined ? queryKeys.conversationPages(workspaceId, skillId, query) : queryKeys.idle('conversation-pages'),
    fetchPage: offset => api.listConversations(workspaceId, { ...(skillId ? { skillId } : {}), q: query, offset }),
    enabled: skillId !== undefined,
  })
}

/** One conversation with every run in it, for the answer it opens on. */
export function useSessionGroup(workspaceId: string, groupId: string | null) {
  return useQuery({
    queryKey: groupId !== null ? queryKeys.conversationDetail(workspaceId, groupId) : queryKeys.idle('conversation-detail'),
    queryFn: () => api.getConversation(workspaceId, groupId!),
    enabled: groupId !== null,
  })
}

/** Who holds a read on one of the viewer's conversations, and what they were lent. */
export function useSessionShares(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.sessionShares(workspaceId) : queryKeys.idle('session-shares'),
    queryFn: () => api.listSessionShares(workspaceId!),
    enabled: !!workspaceId,
  })
}

export function useOntology(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.ontology(workspaceId) : queryKeys.idle('ontology'),
    queryFn: () => api.getOntology(workspaceId!),
    enabled: !!workspaceId,
    // The ontology is plugin-bound.
    // It only changes if the workspace switches `ontologyId` in PRODUCT.md, which is rare,
    // so avoid refetching on every focus.
    staleTime: 60_000,
  })
}

export function useOntologies() {
  return useQuery({
    queryKey: queryKeys.ontologies(),
    queryFn: () => api.getOntologies(),
    // Registered plugins are fixed for a server process, so this rarely changes.
    staleTime: 60_000,
  })
}

/** How many proposals wait, read off the list's total rather than by fetching the list. */
export function usePendingProposalCount(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.proposalCount(workspaceId, 'pending') : queryKeys.idle('proposal-count'),
    queryFn: async () => (await api.listProposals(workspaceId!, { status: 'pending', limit: 1 })).total,
    enabled: !!workspaceId,
  })
}

/**
 * One run's pending proposals, whole.
 *
 * The list carries summaries, so each is fetched by id for its operations.
 * A run files one proposal, so this is one extra call rather than a page of them.
 */
export function useRunPendingProposals(workspaceId: string, runId: string | undefined) {
  return useQuery({
    queryKey: runId !== undefined ? queryKeys.runPendingProposals(workspaceId, runId) : queryKeys.idle('run-pending-proposals'),
    queryFn: async () => {
      const { items } = await api.listProposals(workspaceId, { status: 'pending', skillRunId: runId!, limit: MAX_PAGE_SIZE })
      return Promise.all(items.map(summary => api.getProposal(workspaceId, summary.id)))
    },
    enabled: runId !== undefined,
  })
}

export function useProposal(workspaceId: string, proposalId: string | null) {
  return useQuery({
    queryKey: proposalId !== null ? queryKeys.proposalDetail(workspaceId, proposalId) : queryKeys.idle('proposal-detail'),
    queryFn: () => api.getProposal(workspaceId, proposalId!),
    enabled: proposalId !== null,
  })
}

/** The review queue, a page at a time, with how many of each kind wait. */
export function useInbox(workspaceId: string, tab: InboxTab, showAll: boolean) {
  return usePagedList<InboxItem, InboxResponse>({
    queryKey: queryKeys.inboxPages(workspaceId, tab, showAll ? 'all' : 'mine'),
    fetchPage: offset => api.listInbox(workspaceId, { ...(tab === 'all' ? {} : { kind: tab }), showAll, offset }),
  })
}

export function useProposalValidation(workspaceId: string, proposalId: string | null) {
  return useQuery({
    queryKey: proposalId ? queryKeys.proposalValidation(workspaceId, proposalId) : queryKeys.idle('proposal-validation'),
    queryFn: () => api.validateProposal(workspaceId, proposalId!),
    enabled: !!proposalId,
  })
}

/** The proposal merged onto the graph as it stands, with what a person must settle before it applies. */
export function useProposalMerge(workspaceId: string, proposalId: string | null) {
  return useQuery({
    queryKey: proposalId ? queryKeys.proposalMerge(workspaceId, proposalId) : queryKeys.idle('proposal-merge'),
    queryFn: () => api.getProposalMerge(workspaceId, proposalId!),
    enabled: !!proposalId,
  })
}

/** How many clarifications stand at one status, read off the list's total rather than by fetching the list. */
export function useClarificationCount(workspaceId: string | undefined, status: string) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.clarificationCount(workspaceId, status) : queryKeys.idle('clarification-count'),
    queryFn: async () => (await api.listClarification(workspaceId!, { status, limit: 1 })).total,
    enabled: !!workspaceId,
  })
}

export function useClarificationDetail(workspaceId: string, clarificationId: string | null) {
  return useQuery({
    queryKey: clarificationId ? queryKeys.clarificationDetail(workspaceId, clarificationId) : queryKeys.idle('clarification-detail'),
    queryFn: () => api.getClarification(workspaceId, clarificationId!),
    enabled: !!clarificationId,
  })
}

export function useHistory(workspaceId: string) {
  return usePagedList<CommitMeta>({
    queryKey: queryKeys.historyPages(workspaceId),
    fetchPage: offset => api.listHistory(workspaceId, { offset }),
  })
}

export function useHistoryCommit(workspaceId: string, sha: string | null) {
  return useQuery({
    queryKey: sha ? queryKeys.historyCommit(workspaceId, sha) : queryKeys.idle('history-commit'),
    queryFn: () => api.getCommit(workspaceId, sha as never),
    enabled: !!sha,
  })
}

export function useCommitModelDiff(workspaceId: string, fromSha: string | null, toSha: string | null) {
  const enabled = !!fromSha && !!toSha && fromSha !== toSha
  return useQuery({
    queryKey: enabled
      ? queryKeys.historyModelDiff(workspaceId, fromSha, toSha)
      : queryKeys.idle('history-graph-diff'),
    queryFn: () => api.getCommitModelDiff(workspaceId, fromSha as never, toSha as never),
    enabled,
  })
}

export function useHistoryTags(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.historyTags(workspaceId) : queryKeys.idle('history-tags'),
    queryFn: () => api.listHistoryTags(workspaceId!),
    enabled: !!workspaceId,
  })
}

export function useBatchStatus(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.batch(workspaceId) : queryKeys.idle('batch'),
    queryFn: () => api.getBatchStatus(workspaceId!),
    enabled: !!workspaceId,
  })
}

/**
 * Shared with `ReactorBanner` and the Activity page via React Query's dedup-by-key.
 * `useWorkspaceEvents` invalidates this on every reactor SSE event, so consumers stay live.
 */
/**
 * Every piece of work the workspace has set going, newest first.
 *
 * `useWorkspaceEvents` invalidates this on the same events the batch and reactor views watch,
 * so a running job advances without its own polling.
 */
export function useCoverage(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.coverage(workspaceId) : queryKeys.idle('coverage'),
    queryFn: () => api.getCoverageBoard(workspaceId!),
    enabled: !!workspaceId,
  })
}

/** The workspace's units and every relation between them, one per pair and kind. */
export interface UnitGraph {
  readonly units: readonly UnitNetworkUnit[]
  readonly relations: readonly UnitRelation[]
}

// Defined once, since a new select function on every render would rebuild the graph, and every layout read from it, each time.
function toUnitGraph(network: UnitNetwork): UnitGraph {
  return { units: network.units, relations: unitRelations(network) }
}

/**
 * How the workspace's units relate, read off the graph that cites them.
 * Held for minutes rather than seconds, since each read goes through every unit's text,
 * and a graph change or a sync invalidates it at once.
 */
export function useUnitNetwork(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.unitNetwork(workspaceId) : queryKeys.idle('unit-network'),
    queryFn: () => api.getUnitNetwork(workspaceId!),
    select: toUnitGraph,
    enabled: !!workspaceId,
    staleTime: 5 * 60 * 1000,
  })
}

/** The newest reactor passes, the first page only, which is where a pass still under way sits. */
export function useReactorCycles(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.reactorCyclesLatest(workspaceId) : queryKeys.idle('reactor-cycles-latest'),
    queryFn: () => api.listReactorCycles(workspaceId!),
    enabled: !!workspaceId,
  })
}

/** Every reactor pass, a page at a time, for the Activity list. */
export function usePagedReactorCycles(workspaceId: string) {
  return usePagedList<ReactorCycle>({
    queryKey: queryKeys.reactorCyclePages(workspaceId),
    fetchPage: offset => api.listReactorCycles(workspaceId, { offset }),
  })
}

export function useReactorCycle(workspaceId: string | null | undefined, cycleId: ReactorCycleId | null) {
  return useQuery({
    queryKey: workspaceId && cycleId !== null ? queryKeys.reactorCycleDetail(workspaceId, cycleId) : queryKeys.idle('reactor-cycle-detail'),
    queryFn: () => api.getReactorCycle(workspaceId!, cycleId!),
    enabled: !!workspaceId && cycleId !== null,
  })
}

export function useViewKinds() {
  return useQuery({ queryKey: queryKeys.viewKinds(), queryFn: () => api.listViewKinds() })
}

/** The documents gathered under their subjects, a page at a time, matched on the server against `query`. */
export function useDocuments(workspaceId: string, query: string) {
  return usePagedList<DocumentGroup>({
    queryKey: workspaceId ? queryKeys.documentPages(workspaceId, query) : queryKeys.idle('document-pages'),
    fetchPage: offset => api.listDocuments(workspaceId, { q: query, offset }),
    enabled: workspaceId !== '',
  })
}

export function useView(workspaceId: string, path: string | undefined) {
  return useQuery({
    queryKey: workspaceId && path !== undefined ? queryKeys.viewDetail(workspaceId, path) : queryKeys.idle('view-detail'),
    queryFn: () => api.readView(workspaceId, path!),
    enabled: workspaceId !== '' && path !== undefined,
  })
}
