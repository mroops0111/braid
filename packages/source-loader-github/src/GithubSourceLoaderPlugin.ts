import type { SourceLoaderContext, SourceLoaderPlugin } from '@braidhq/core'
import type { Timestamp } from '@braidhq/schema'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineSourceLoaderPlugin } from '@braidhq/sdk'
import { stringify as stringifyYaml } from 'yaml'
import { z } from 'zod'

/**
 * Inject `fetchFn` for tests. Real callers use globalThis.fetch.
 */
export type FetchFn = typeof globalThis.fetch

export const GithubLoaderConfig = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  state: z.enum(['open', 'closed', 'all']).default('all'),
  labels: z.array(z.string().min(1)).optional(),
  includeComments: z.boolean().default(true),
  /**
   * Deprecated. Once controlled whether PR-shaped entries leaked into the issue list.
   * Now hard-wired to `false`,
   * since the loader's "realized intent" semantics (see below) treat PRs as the code-side artefact, not as intent.
   * Setting this to `true` is silently ignored after a one-time warn, so existing configs do not break.
   * Drop the field at your next config edit.
   */
  includePullRequests: z.boolean().default(false),
  /** REST base URL. Override for GitHub Enterprise. */
  apiBaseUrl: z.string().default('https://api.github.com'),
  /** GraphQL endpoint. Defaults to `${apiBaseUrl}/graphql`. */
  graphqlUrl: z.string().optional(),
})
export type GithubLoaderConfig = z.infer<typeof GithubLoaderConfig>

/** The host a delivery arrives from, given the REST base a config points at. */
function webHostOf(apiBaseUrl: string): string {
  try {
    return new URL(apiBaseUrl).host.toLowerCase().replace(/^api\./, '')
  }
  catch {
    return 'github.com'
  }
}

export interface GithubLoaderDeps {
  /**
   * Resolve a fresh access token for a given `(workspaceId, sourceId)`.
   * The composition root implements this against its OAuth token store.
   * Tests can return a static token regardless of context.
   */
  resolveAccessToken: (context: SourceLoaderContext) => Promise<string>
  /** Inject for tests. Real callers use globalThis.fetch. */
  fetchFn?: FetchFn
}

interface RawIssue {
  number: number
  title: string
  state: string
  user: { login: string } | null
  labels: Array<{ name: string } | string>
  body: string | null
  html_url: string
  created_at: string
  updated_at: string
  pull_request?: unknown
  comments: number
}

interface RawComment {
  user: { login: string } | null
  body: string | null
  created_at: string
  updated_at: string
}

interface CursorFile {
  owner: string
  repo: string
  since: string
}

const CURSOR_FILENAME = '.braid-github-cursor.json'

/**
 * Build a SourceLoader for a GitHub repository's Issues.
 * The `destination` is owned by the loader.
 * Each issue is written as `<destination>/issues/<number>.md`,
 * with a deterministic YAML frontmatter, body, and `## Comments` section.
 * Untouched issues stay byte-identical across `sync`, so downstream sha-based fingerprints don't churn.
 *
 * **Realized-intent filter (always on)**: an issue is written to disk only when its state is `closed`,
 * and at least one merged pull request is cross-referenced from it via `CROSS_REFERENCED_EVENT` timeline items,
 * which cover PRs that link the issue with or without closing keywords.
 * This implements Braid's stated "intent + code convergence" contract.
 * Pure speculative intent (open issues, abandoned issues, docs-only closes) does not pollute the ledger,
 * and the same workspace re-provision is idempotent.
 * The check uses GitHub's GraphQL API.
 * Setups behind an enterprise proxy that only exposes REST can override `graphqlUrl`.
 *
 * Auth: the composition root injects `resolveAccessToken`, keyed by `(workspaceId, sourceId)`,
 * so the loader never reads an env var or config secret.
 * Only the rendered markdown lands in `destination`.
 */
export function createGithubLoader(deps: GithubLoaderDeps): SourceLoaderPlugin {
  const fetchFn: FetchFn = deps.fetchFn ?? globalThis.fetch

  return defineSourceLoaderPlugin({
    kind: 'github',
    configSchema: GithubLoaderConfig,
    provision: async (config, destination, context) => {
      const issuesDir = join(destination, 'issues')
      await mkdir(issuesDir, { recursive: true })
      warnDeprecated(config)
      const headers = buildHeaders(await deps.resolveAccessToken(context))
      const rawIssues = await fetchIssues(fetchFn, config, headers, undefined)
      const issues = await filterAndAnnotateRealizedIntent(fetchFn, config, headers, rawIssues)
      // Cursor advances over every raw issue we examined, not just survivors of the realized-intent filter.
      // See the same comment in `sync`.
      let mostRecent = ''
      for (const raw of rawIssues) {
        if (raw.updated_at > mostRecent)
          mostRecent = raw.updated_at
      }
      for (const { issue, mergedPRs } of issues) {
        const comments = await fetchCommentsIfNeeded(fetchFn, config, headers, issue)
        const markdown = renderIssueMarkdown(config, issue, comments, mergedPRs)
        const path = join(issuesDir, `${issue.number}.md`)
        await writeIfChanged(path, markdown)
      }
      if (mostRecent)
        await writeCursor(destination, { owner: config.owner, repo: config.repo, since: mostRecent })
      return {
        localPath: destination,
        metadata: {
          owner: config.owner,
          repo: config.repo,
          issueCount: issues.length,
          fetchedRaw: rawIssues.length,
        },
        fetchedAt: new Date().toISOString() as Timestamp,
      }
    },
    sync: async (config, destination, context) => {
      const issuesDir = join(destination, 'issues')
      await mkdir(issuesDir, { recursive: true })
      warnDeprecated(config)
      const headers = buildHeaders(await deps.resolveAccessToken(context))
      const cursor = await readCursor(destination)
      const sinceParam = cursor?.owner === config.owner && cursor.repo === config.repo
        ? cursor.since
        : undefined
      const rawIssues = await fetchIssues(fetchFn, config, headers, sinceParam)
      const issues = await filterAndAnnotateRealizedIntent(fetchFn, config, headers, rawIssues)
      let added = 0
      let updated = 0
      // Advance the cursor across every raw issue we examined this sync, not just survivors.
      // Otherwise an issue that is filtered out (no merged PR yet) keeps appearing in every subsequent `since=` query,
      // and re-burns one GraphQL probe per sync until it eventually merges,
      // which on a chatty repo can starve the rate budget.
      let mostRecent = cursor?.since ?? ''
      for (const raw of rawIssues) {
        if (raw.updated_at > mostRecent)
          mostRecent = raw.updated_at
      }
      for (const { issue, mergedPRs } of issues) {
        const comments = await fetchCommentsIfNeeded(fetchFn, config, headers, issue)
        const markdown = renderIssueMarkdown(config, issue, comments, mergedPRs)
        const path = join(issuesDir, `${issue.number}.md`)
        const result = await writeIfChanged(path, markdown)
        if (result === 'added')
          added++
        else if (result === 'updated')
          updated++
      }
      // Reactive orphan delete.
      // Any issue that came back via `since=`, but failed the realized-intent filter, gets its on-disk file removed.
      // Reasons it fails include being re-opened, an unmerged PR, and a removed label.
      // This keeps the intent dir aligned with the current filter without a separate full-scan path.
      // Issues that have not been touched since the last cursor do not show up in `rawIssues`.
      // Those need a manual full reconcile, not in scope for incremental sync.
      const survivors = new Set(issues.map(i => i.issue.number))
      let removed = 0
      for (const raw of rawIssues) {
        if (raw.pull_request !== undefined || survivors.has(raw.number))
          continue
        const removedPath = join(issuesDir, `${raw.number}.md`)
        if (await fileExists(removedPath)) {
          await rm(removedPath)
          removed++
        }
      }
      if (mostRecent)
        await writeCursor(destination, { owner: config.owner, repo: config.repo, since: mostRecent })
      return {
        changed: added + updated + removed > 0,
        added,
        updated,
        removed,
        metadata: {
          owner: config.owner,
          repo: config.repo,
          since: sinceParam ?? null,
          fetchedRaw: rawIssues.length,
        },
        fetchedAt: new Date().toISOString() as Timestamp,
      }
    },
    /**
     * A unit here is one issue, written as `<number>.md`,
     * so the link goes to the issue rather than to a file in a tree.
     * Line numbers describe the local rendering and mean nothing upstream, so they are dropped.
     */
    webUrlFor: ({ config, unitPath }) => {
      const number = /(\d+)\.md$/.exec(unitPath)?.[1]
      if (!number)
        return null
      return `https://${webHostOf(config.apiBaseUrl)}/${config.owner}/${config.repo}/issues/${number}`
    },

    /**
     * An issue names another as `#12`, or by its full URL on this repository.
     * A number may belong to a pull request rather than an issue, which names no unit and is dropped by the caller.
     */
    unitLinks: ({ config, content }) => {
      const numbers = new Set<string>()
      for (const match of content.matchAll(/(?<![\w&/])#(\d+)\b/g))
        numbers.add(match[1]!)
      const own = new RegExp(`${escapeRegExp(webHostOf(config.apiBaseUrl))}/${escapeRegExp(config.owner)}/${escapeRegExp(config.repo)}/issues/(\\d+)`, 'gi')
      for (const match of content.matchAll(own))
        numbers.add(match[1]!)
      return [...numbers].map(number => `issues/${number}.md`)
    },

    webhook: {
      // Deliveries come from the web host, not the API host, so drop the `api.` prefix.
      // Knowing that mapping is fine here, this package is GitHub-specific by definition,
      // unlike the generic git loader.
      upstream: config => ({ host: webHostOf(config.apiBaseUrl), path: `${config.owner}/${config.repo}` }),
      // This loader pulls issues and (optionally) comments.
      // Push and other code-side events do not change what we would re-fetch, so accept but skip them.
      // The receiver returns 202 (preserving GitHub's retry posture) without spending an API call.
      shouldDispatch: (_config, delivery) =>
        delivery.event === 'issues'
        || delivery.event === 'issue_comment'
        || delivery.event === 'ping',
    },
  })
}

function buildHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'braid-source-loader-github',
  }
  const trimmed = token.trim()
  if (trimmed.length > 0)
    headers.Authorization = `Bearer ${trimmed}`
  return headers
}

async function fetchIssues(
  fetchFn: FetchFn,
  config: GithubLoaderConfig,
  headers: Record<string, string>,
  since: string | undefined,
): Promise<RawIssue[]> {
  const params = new URLSearchParams()
  params.set('state', config.state)
  params.set('per_page', '100')
  params.set('sort', 'updated')
  params.set('direction', 'asc')
  if (config.labels && config.labels.length > 0)
    params.set('labels', config.labels.join(','))
  if (since)
    params.set('since', since)
  let url = `${config.apiBaseUrl}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/issues?${params.toString()}`
  const out: RawIssue[] = []
  while (url) {
    const response = await fetchFn(url, { headers })
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`githubLoader: GET ${url} failed (${response.status}): ${body.slice(0, 200)}`)
    }
    const page = (await response.json()) as RawIssue[]
    for (const issue of page) {
      // PR-shaped entries are the code-side artefact.
      // Their merged state is what gates issue inclusion in the realized-intent filter.
      // They never become intent units themselves.
      if (issue.pull_request !== undefined)
        continue
      out.push(issue)
    }
    url = parseNextLink(response.headers.get('link')) ?? ''
  }
  return out
}

/**
 * Per-issue snapshot of merged PRs that closed it.
 * An empty list means the issue is filtered out by the realized-intent gate.
 * A non-empty list means the issue passes the gate,
 * and carries provenance bundles the markdown frontmatter ships to readers.
 */
interface MergedPRRef {
  readonly number: number
  readonly mergeCommit: string | null
}

interface RealizedIntentIssue {
  readonly issue: RawIssue
  readonly mergedPRs: readonly MergedPRRef[]
}

/**
 * Apply the "realized intent" filter.
 * Keep only issues that have at least one merged PR in their `closedByPullRequestsReferences` association,
 * and annotate each surviving issue with the merged-PR refs, so the markdown frontmatter can carry the provenance.
 *
 * GitHub REST does not expose closed-by-PR directly.
 * It gives only `commit_id` on closed events, which is set for PR merges but also for plain commit-close references.
 * GraphQL's `closedByPullRequestsReferences` is the canonical source.
 * One round-trip per issue keeps the code simple.
 * Batching with aliased subqueries is a future optimisation if rate limits bite.
 */
async function filterAndAnnotateRealizedIntent(
  fetchFn: FetchFn,
  config: GithubLoaderConfig,
  headers: Record<string, string>,
  issues: readonly RawIssue[],
): Promise<readonly RealizedIntentIssue[]> {
  const out: RealizedIntentIssue[] = []
  for (const issue of issues) {
    // PRs (which REST returns alongside issues) are the code-side artefact, not the intent.
    // Always skip them irrespective of the deprecated `includePullRequests` knob.
    if (issue.pull_request !== undefined)
      continue
    // Only closed issues count.
    // Open issues, even ones with a merged PR already linked, are still in flight and may need more work.
    if (issue.state !== 'closed')
      continue
    const mergedPRs = await fetchLinkedMergedPRs(fetchFn, config, headers, issue.number)
    if (mergedPRs.length === 0)
      continue
    out.push({ issue, mergedPRs })
  }
  return out
}

interface LinkedPRNode {
  number: number
  merged: boolean
  mergeCommit: { oid: string } | null
}

interface CrossRefEventNode {
  source: ({ __typename: 'PullRequest' } & LinkedPRNode) | { __typename: string }
}

interface TimelineQueryResponse {
  data?: {
    repository?: {
      issue?: {
        timelineItems?: { nodes: CrossRefEventNode[] }
      }
    }
  }
  errors?: Array<{ message: string }>
}

// CROSS_REFERENCED_EVENT covers every PR that mentions the issue.
// Closing-keyword PRs ("Closes #N"), in-flight "WIP for #N" PRs,
// and follow-ups that just reference the issue all generate this event.
// That is broader than `closedByPullRequestsReferences`, which only returns PRs with a closing keyword.
// The realized-intent semantic is "any merged PR is associated with this closed issue", not "the PR that closed it".
const LINKED_MERGED_PRS_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT]) {
        nodes {
          ... on CrossReferencedEvent {
            source {
              __typename
              ... on PullRequest {
                number
                merged
                mergeCommit { oid }
              }
            }
          }
        }
      }
    }
  }
}`

async function fetchLinkedMergedPRs(
  fetchFn: FetchFn,
  config: GithubLoaderConfig,
  headers: Record<string, string>,
  issueNumber: number,
): Promise<readonly MergedPRRef[]> {
  const url = config.graphqlUrl ?? `${config.apiBaseUrl}/graphql`
  const response = await fetchFn(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: LINKED_MERGED_PRS_QUERY,
      variables: { owner: config.owner, repo: config.repo, number: issueNumber },
    }),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    if (response.status === 401) {
      throw new Error(
        // A 401 means the resolved GitHub token is invalid or expired.
        // Surface it so the source is flagged needs-auth for reconnect.
        `githubLoader: GitHub GraphQL returned 401 for issue ${issueNumber}. The GitHub connection is invalid or expired, reconnect the source.`,
      )
    }
    throw new Error(`githubLoader: GraphQL POST failed (${response.status}) for issue ${issueNumber}: ${body.slice(0, 200)}`)
  }
  const payload = await response.json() as TimelineQueryResponse
  if (payload.errors && payload.errors.length > 0)
    throw new Error(`githubLoader: GraphQL errors for issue ${issueNumber}: ${payload.errors.map(e => e.message).join('; ')}`)
  // A GitHub App reads only the repositories it is installed on,
  // and an uninstalled one answers with a null repository, not an error.
  // Reading that as "no linked PR" files every issue as unrealized, and reports a clean sync that wrote nothing,
  // which is the one outcome nobody can diagnose from the outside.
  const repository = payload.data?.repository
  if (!repository || !repository.issue) {
    throw new Error(
      `githubLoader: GitHub returned no issue ${issueNumber} on ${config.owner}/${config.repo}. `
      + 'Install the GitHub App on that repository and grant it read access to issues and pull requests.',
    )
  }
  const nodes = repository.issue.timelineItems?.nodes ?? []
  const seen = new Set<number>()
  const out: MergedPRRef[] = []
  for (const node of nodes) {
    if (node.source.__typename !== 'PullRequest')
      continue
    const pr = node.source as { __typename: 'PullRequest' } & LinkedPRNode
    if (!pr.merged || seen.has(pr.number))
      continue
    seen.add(pr.number)
    out.push({ number: pr.number, mergeCommit: pr.mergeCommit?.oid ?? null })
  }
  return out
}

let warnedDeprecatedIncludePullRequests = false
function warnDeprecated(config: GithubLoaderConfig): void {
  if (config.includePullRequests && !warnedDeprecatedIncludePullRequests) {
    warnedDeprecatedIncludePullRequests = true

    console.warn(
      'githubLoader: `includePullRequests` is deprecated and now always treated as false. '
      + 'The realized-intent filter excludes PR-shaped entries; remove the flag from PRODUCT.md.',
    )
  }
}

async function fetchCommentsIfNeeded(
  fetchFn: FetchFn,
  config: GithubLoaderConfig,
  headers: Record<string, string>,
  issue: RawIssue,
): Promise<RawComment[]> {
  if (!config.includeComments || issue.comments === 0)
    return []
  const params = new URLSearchParams()
  params.set('per_page', '100')
  let url = `${config.apiBaseUrl}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/issues/${issue.number}/comments?${params.toString()}`
  const out: RawComment[] = []
  while (url) {
    const response = await fetchFn(url, { headers })
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`githubLoader: GET ${url} failed (${response.status}): ${body.slice(0, 200)}`)
    }
    const page = (await response.json()) as RawComment[]
    out.push(...page)
    url = parseNextLink(response.headers.get('link')) ?? ''
  }
  out.sort((a, b) => a.created_at.localeCompare(b.created_at))
  return out
}

function renderIssueMarkdown(
  config: GithubLoaderConfig,
  issue: RawIssue,
  comments: readonly RawComment[],
  mergedPRs: readonly MergedPRRef[],
): string {
  const labels = (issue.labels ?? [])
    .map(l => typeof l === 'string' ? l : l.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
    .sort()
  const frontmatter = {
    number: issue.number,
    title: issue.title,
    state: issue.state,
    author: issue.user?.login ?? null,
    labels,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    url: issue.html_url,
    // The merged PRs linked to this closed issue.
    // Drives the realized-intent semantics,
    // an issue only lands here when state is `closed` and at least one linked merged PR exists.
    linkedMergedPRs: mergedPRs.map(p => ({ number: p.number, mergeCommit: p.mergeCommit })),
  }
  const yaml = stringifyYaml(frontmatter, { lineWidth: 0 }).trimEnd()
  const body = (issue.body ?? '').trimEnd()
  const parts = [`---\n${yaml}\n---`, '', body]
  if (config.includeComments && comments.length > 0) {
    parts.push('', '## Comments')
    for (const comment of comments) {
      const author = comment.user?.login ?? 'unknown'
      parts.push('', `### ${author} — ${comment.created_at}`, '', (comment.body ?? '').trimEnd())
    }
  }
  return `${parts.join('\n').trimEnd()}\n`
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  }
  catch {
    return false
  }
}

async function writeIfChanged(path: string, content: string): Promise<'added' | 'updated' | 'unchanged'> {
  let existing: string | undefined
  try {
    existing = await readFile(path, 'utf-8')
  }
  catch {
    existing = undefined
  }
  if (existing === content)
    return 'unchanged'
  await writeFile(path, content, 'utf-8')
  return existing === undefined ? 'added' : 'updated'
}

async function readCursor(destination: string): Promise<CursorFile | undefined> {
  try {
    const raw = await readFile(join(destination, CURSOR_FILENAME), 'utf-8')
    return JSON.parse(raw) as CursorFile
  }
  catch {
    return undefined
  }
}

async function writeCursor(destination: string, cursor: CursorFile): Promise<void> {
  await writeFile(
    join(destination, CURSOR_FILENAME),
    `${JSON.stringify(cursor, null, 2)}\n`,
    'utf-8',
  )
}

function parseNextLink(header: string | null): string | undefined {
  if (!header)
    return undefined
  for (const part of header.split(',')) {
    const match = part.trim().match(/^<([^>]+)>;\s*rel="next"$/)
    if (match)
      return match[1]
  }
  return undefined
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
