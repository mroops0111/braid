# @braidhq/server

Braid keeps a product's intent and its code aligned in one knowledge graph. `@braidhq/server` is the process that runs it. It wires core's ports to real filesystem, git, and vendor adapters, exposes the graph over HTTP, and drives the agents that fill it.

## Role

Server is the composition root and the presentation layer. It turns the framework into a running application.

- **The Wiring**: The composition root that binds core's ports to concrete adapters, the one place infrastructure is instantiated.
- **The Adapters**: Filesystem and git implementations of core's repositories and history, plus the subprocess runner that executes skills.
- **The API**: A REST and SSE surface built on Hono, one router per resource, with authentication, workspace scoping, and an OpenAPI 3 spec at `GET /openapi.json`.
- **The Run Wire**: A run is read over AG-UI at `GET /workspaces/:workspaceId/agui`. The translation from an agent's own events sits at this edge and nowhere else.
- **The Render Calls**: The routes a skill calls to draw its output. Each is an operation on the spec above, so it is also a named MCP tool with a schema, and the agent fills in fields rather than formatting prose.

## Positioning: framework kernel and worldview preset

Braid is worldview-agnostic. The intent-graph engine, workspaces, proposals, HITL review, the reactor, and the authorization policy, knows nothing about software. A worldview supplies the rest: an ontology plus the storage, source loaders, and agent that serve it. The software worldview, a DDD ontology whose sources split into `intent` and `code`, is the default, not a built-in.

Two layers share this package for now.

- **Kernel**: `composeApp`, routes, middleware, policy, auth mode, and the generic filesystem infrastructure. Worldview-agnostic. `composeApp` registers no plugin, a caller hands it a `PluginRegistry`. Nothing here imports a concrete ontology, storage, loader, or agent.
- **Coding preset**: `composeFsApp` assembles the default bundle, Kuzu storage, the DDD ontology, the git, github, and drive loaders, and the claude-code agent, over filesystem persistence. Its default identities live as `DEFAULT_*` constants at the head of the file.

A future app, a story world or a research-notes base, reuses the kernel and swaps the preset for its own ontology and adapters. When that second worldview arrives, the coding preset extracts into its own package, `@braidhq/preset-code`, and this package drops its plugin dependencies. Until a second worldview exists that pressure is speculative, so both layers stay here at no cost. The seam is `composeApp`: whatever the kernel reaches without a concrete plugin already belongs to it.

Such an app does not have to reimplement the runtime to get there. `composeFsAppWithRegistry(buildRegistry, options)` runs the same filesystem assembly as `composeFsApp`, the subprocess skill runner, the fs unit lister, and every fs repository, over a registry the caller builds. `composeFsApp` is that call with the preset's bundle. A deployment that only adds a loader to the preset passes it to `startServer`, which takes the same `extraXxxPlugins` options and keeps the shutdown that closes the graph store.

## Structure

The package layers outward from core. Infrastructure implements core's ports, routes expose them, and composition binds the two.

```
src/
├── server.ts          process entry, serves the app
├── app.ts             builds the Hono app, mounts middleware and routes
├── composeApp.ts      the worldview-agnostic kernel root
├── composeFsApp.ts    the coding preset, filesystem and vendor adapters
├── startup.ts         blocking per-workspace boot steps
├── authMode.ts        AuthMode strategy, localTrust and authenticated
├── routes/            one router per resource, including agui, blocks, and views
├── middleware/        auth, cors, error mapping, workspace scoping
├── policy/            authorization rules
└── infrastructure/   adapters behind core ports, one folder per domain concern
    ├── hitl/         proposal and clarification stores
    ├── agui/         the translation from agent events to AG-UI events
    ├── workspace/    workspace repository, registry, discovery, PRODUCT.md writer
    ├── skill/        skill registry, run store, subprocess runner and its event stream
    ├── source/       source unit observations, digests, intent listing
    ├── model/        graph serializer
    ├── reactor/      reactor cycle store
    ├── batch/        batch plan store
    ├── history/      GitWorkspaceHistory, commit messages
    ├── users/, auth/, secrets/, oauth/   host services, no core port
    └── _shared/      cross-cutting fs plumbing, paths, json store, frontmatter
```

- **composeApp / composeFsApp**: The kernel root and the coding preset. `composeApp` takes a deps object, registers no plugin, and defaults every unset port to an in-memory adapter. Proposal drafts are always in memory, since no durable store exists for them. `composeFsAppWithRegistry` builds the filesystem, git, and vendor adapters over a caller-supplied registry, then hands the result to `composeApp`. `composeFsApp` is that call with the default bundle, and production runs it. See Positioning above.
- **startup**: The two boot passes, `startupBeforeServe` and `startupAfterServe`. See Startup below for the full order.
- **infrastructure**: The real adapters behind core's ports, grouped by domain concern to mirror `core/domain`, never by storage technology. Each folder owns one aggregate's adapter, so a future SQLite or Postgres store lands beside the filesystem one instead of in a separate `sql/` tree. `hitl/` persists proposals and clarifications, `workspace/` the graph and workspace files, `history/` records every change as a git commit, `skill/` runs a skill as a subprocess and streams its events back. `_shared/` holds the cross-cutting fs plumbing, its underscore marking it as the one folder that is not a domain concern, matching `routes/_shared.ts`. `users/ auth/ secrets/ oauth/` are host services with no core port.
- **routes**: One `createXxxRouter(deps)` per resource, each taking only the services it needs. Bodies validate through zod, path ids parse through their branded schema.
- **agui**: The only place an agent's own event shape is known. Everything downstream reads the normalised protocol form, so a second agent that speaks AG-UI natively moves this translation rather than the surfaces.
- **middleware**: The cross-cutting edge. Auth resolves the user, workspace middleware scopes and authorizes the request, and the error middleware maps `BraidError` subclasses to problem+json status codes.

## Startup

The blocking phase runs inside `composeFsApp` before the server accepts a request, in two groups.

Provision host identity, who may use this server:

1. `authMode.provision` seeds what the deployment's mode needs. Local trust seeds the `local-user` fallback account, authenticated mode seeds nothing, since the authorization server decides who signs in. See Auth Mode below.

Reconcile workspaces, register then boot each:

2. `discoverCanonicalWorkspaces` registers workspaces present on disk but absent from the registry.
3. `ensureWorkspaceOwners` gives any ownerless workspace the auth mode's default principal, or throws under authenticated mode where every workspace must have an explicit owner.
4. `startupBeforeServe` runs the per-workspace pass. Per workspace it provisions the git repo and store, recovers a batch left running by a killed process, subscribes the reactor when the workspace opts in, starts the source poller unless the workspace turned polling off, and fires a catch-up sync for each loader-backed source.

After `serve()`, the background phase runs cosmetic recovery that need not finish first, via `startupAfterServe`:

5. `reapOrphanRuns` marks runs left without a completion, from a killed process, as aborted so the UI does not show them active forever.

Both passes live in `startup.ts`, `startupBeforeServe` before `serve()` and `startupAfterServe` after. A new blocking per-workspace step is added to `startupBeforeServe`, a new background step to `startupAfterServe`. Provisioning tied to one adapter stays next to that adapter's construction. Source loaders take part without a bespoke step, the sync in step 4 fires for any registered loader.

## Source Freshness

Every sync trigger goes through `SourceSyncService`, which collapses concurrent triggers for one source into a single pass and records the outcome under `artifacts/source-sync-state/`. Calling `SourceLoaderRunner` directly still syncs, but takes no lock and records nothing.

A source opts in with `sync: { maxStalenessMs }` in `PRODUCT.md`. Two mechanisms act on that budget, and only the first is load-bearing.

- **The guarantee**: `ensureWorkspaceFresh` refreshes stale sources before a skill run reads them. Best effort and time-bounded, so an unreachable remote leaves the run on the previous mirror instead of failing it.
- **The optimisation**: `SourcePollingService` warms sources between reads, with per-source spread and exponential backoff. Stopping it costs latency, never staleness.

`polling: { enabled: false }` kills the poller for a workspace. The guarantee has no switch, since it can never block work.

## Serving Studio

Point `BRAID_STUDIO_ROOT` at Studio's built files and this server serves them too. `@braidhq/studio` ships them, and its `assets` entry reports the path. One origin for the UI and the API keeps a deployment out of CORS on the path that matters. Unset changes nothing, which is what a dev install wants.

The static handler sits ahead of the auth gate, because the app shell is what a signed-out visitor loads in order to sign in. The API behind it stays gated.

## Deployment

`Dockerfile` and `compose.yaml` at the repo root run the server with Studio on one origin. The image installs `git`, `uvx`, and `claude`, all three of which the server shells out to.

**Persist `BRAID_HOME`.** It holds the mirrors, the graph, the artifacts, and each workspace's git history. Without a volume every redeploy re-clones and loses the rest.

| Variable | Why |
|---|---|
| `BRAID_LOCAL_TRUST=false` | Requires a real login. Left true, every caller is trusted |
| `BRAID_STUDIO_URL` | Where users reach Studio, and the browser origin trusted by default |
| `BRAID_API_URL` | Where callers reach this API. Unset, it is loopback, and every OAuth redirect points at the deployment's own machine |
| `BRAID_STUDIO_ROOT` | Serve the UI from this process |
| `BRAID_OIDC_ISSUER` | The authorization server people sign in through. It also turns the MCP endpoint on. Its id tokens must carry `email` with `email_verified: true`, which some issuers, such as Entra ID, leave out unless configured to release it |
| `BRAID_OIDC_CLIENT_ID` / `_SECRET` | Braid's own client there, for the browser sign-in |
| `BRAID_GOOGLE_CLIENT_ID` / `_SECRET` | Connects a Google Drive source |
| `BRAID_ADMIN_EMAILS` | Who may create workspaces and manage the roster |
| `CLAUDE_CODE_OAUTH_TOKEN` | The agent's credential, from `claude setup-token`. The shared seat everyone falls back to |
| `BRAID_SECRET_KEY` | 32 bytes, base64. Encrypts the credentials people save for themselves. Unset, none can be saved |
| `BRAID_SECRET_KEY_PREVIOUS` | The key being rotated out. Records written under it are read and rewritten under the current one |
| `BRAID_AGENT_UPSTREAM_URL` | The API agent runs reach through this server. Unset, the vendor's own |
| `BRAID_CORS_ORIGINS` | Extra browser origins, only for a Studio served elsewhere. Sign-in returns a session only to Studio's own origin and these |
| `BRAID_SESSION_TTL_HOURS` | How long a session lasts after sign-in, from one minute to ten years. Unset, a week. A session issued before sessions expired lasts this long from when it was issued |
| `BRAID_OIDC_AUDIENCE` | What a token must name as its audience. Unset, it is `BRAID_API_URL` |
| `BRAID_OIDC_SCOPES` | Scopes the browser sign-in asks for beside `openid email profile`, space-separated, such as the one that picks an organization at the issuer. It picks the login page and does not limit who may sign in |
| `BRAID_MCP_ENABLED=false` | Turns the MCP endpoint off on a server that could otherwise serve it |
| `BRAID_MCP_GATEWAY_PORT` | Loopback port the gateway binds behind this server. Unset, `4322` |
| `BRAID_MCP_GATEWAY_CLIENT_ID` / `_SECRET` | The endpoint's own client at that authorization server, used to exchange a caller's token |
| `BRAID_SUBEDIT=off` | Checks descriptions with braid's own rules alone, for a server that cannot download subedit |

Naming a real `BRAID_STUDIO_URL` stops localhost being trusted, so a dev origin has to be listed in `BRAID_CORS_ORIGINS` to keep working against that server.

`BRAID_API_URL` is the address the outside world uses. Both redirects derive from it, `/auth/oidc/callback` for signing in and `/oauth/google/callback` for connecting a Drive source, and each has to be registered with its provider exactly as derived. Agents and the MCP gateway ignore it and call back on loopback, so a proxy, a split-horizon DNS, or a private certificate never breaks a skill run.

`CLAUDE_CODE_OAUTH_TOKEN` is one person's subscription, so every user's runs draw on that seat's limits. A Console API key bills more honestly for a shared server. Do not set `ANTHROPIC_API_KEY` alongside it, the key wins and the subscription goes unused.

Set `BRAID_SECRET_KEY` and each person can save their own credential under Settings, and their runs spend it instead of the shared seat. A run never receives the credential. It is pointed at this server and given a stand-in that expires with the run, so a planted skill reading its whole environment finds nothing worth taking. Without the key nothing is stored, since encrypting under a key the code could derive would read as protection while offering none.

```bash
openssl rand -base64 32
```

For the desktop client, `pnpm bundle:remote` builds a shell without the embedded server, which is what someone connecting to a deployed server wants.

## Writing Style

Every description a draft holds is checked against a writing style, and the server fixes what is mechanical, such as the space between CJK and Latin text, as each `put` stores it. What needs a rewrite comes back as a warning, so the style never refuses a change.

The style is composed from three layers, each over the one before.

1. **Braid**: Markdown only, with comments and commit messages switched off
2. **Ontology**: each node type's sections, as its `descriptionTemplate` declares them, with headings in each language
3. **Workspace**: a `subedit.toml` at the workspace's root, in `$BRAID_HOME/workspaces/<name>/`

The workspace's settings, such as `[rules]`, lay over braid's key by key. A `[templates.<type>]` table replaces that type's template, and braid binds it to the type's descriptions itself, so its `paths` are ignored. A title given as a string serves every language, and one given as a table, such as `{ en = "Reason", zh-Hant = "原因" }`, serves the languages it names. A language some heading leaves unnamed keeps the ontology's template. What the file gets wrong is skipped and listed under Config Problem in the guide each skill session reads, which is the file `$BRAID_WRITING_STYLE` names.

subedit runs through `uvx`, which downloads it and Vale on first use, and the server starts that download when it boots. A server that cannot reach PyPI fails each check, so set `BRAID_SUBEDIT=off` there, which leaves braid's own two checks, that a description opens with a paragraph and that a name holds no Markdown.

## Sign-In

One way in, never two. Braid runs the authorization code flow itself and issues its own session, the pattern OAuth 2.0 for Browser-Based Applications recommends, so no token ever reaches browser storage.

Studio signs in through the authorization server `BRAID_OIDC_ISSUER` names, and the MCP endpoint answers to the same one. Without an issuer, or without `BRAID_OIDC_CLIENT_ID` and `_SECRET`, nobody can sign in, and the server says so at boot.

The issuer decides who may sign in, and Braid keeps no list of its own. Anyone it signs in gets a user record, so admitting and revoking a person happen there. An invite only sets the server role a new record starts with. Deleting a user ends their sessions but does not keep them out, since their next sign-in creates a fresh record. A server that still has `BRAID_ALLOWED_DOMAINS` or `BRAID_ALLOWED_EMAILS` set refuses to boot, rather than quietly admitting the people those lists kept out.

Google itself can be the issuer, as `https://accounts.google.com` with the client the Drive source uses and `/auth/oidc/callback` added to its redirects. Then any Google account can sign in, so a deployment that must restrict who gets in puts an identity provider such as Keycloak or ZITADEL in front, with Google federated behind it.

Signing out ends the session here and then at the issuer, through RP-Initiated Logout. Without that second step the issuer still knows who this is, and the next sign-in returns without asking, which on a shared machine hands the next person the previous one's account.

## Auth Mode

One axis separates a trusted local install from an authenticated remote server, who the implicit user is. Rather than scatter that decision, an `AuthMode` strategy carries it, and the auth and ownership code reads the strategy, never a hardcoded `local-user`.

```mermaid
classDiagram
    class AuthMode {
        <<interface>>
        +defaultPrincipal: UserId | null
        +requiresAuth: boolean
        +provision(context) Promise
    }
    class localTrust {
        <<const>>
        defaultPrincipal = local-user
        requiresAuth = false
        provision() seeds local-user
    }
    class authenticated {
        <<const>>
        defaultPrincipal = null
        requiresAuth = true
        provision() seeds nothing
    }
    AuthMode <|.. localTrust
    AuthMode <|.. authenticated
```

Two consumers read the strategy, neither a hardcoded account. `authMiddleware` resolves the caller, applying the Bearer gate under `requiresAuth` and falling back to `defaultPrincipal` when one is present. `ensureWorkspaceOwners` gives an ownerless workspace the principal, or throws when there is none.

`composeFsApp` picks the mode from `BRAID_LOCAL_TRUST`, local trust by default. Adding a mode, a service account or an SSO-only deployment, is a new `AuthMode`, with no change to the middleware, the ownership code, or boot.

## Authorization

Every gated action is a capability. The server is the authoritative check, and Studio mirrors the same list to grey out affordances it cannot use. The authoritative logic is `packages/server/src/policy/checks.ts`, the matrix below is a readable mirror of it.

### Where the decision happens

A request's permission is decided in three steps, all under `policy/`.

1. `resolveViewer(user, member)` builds a `ViewerContext` once per request, the caller's `effectiveRole` in this workspace. It is the sole place a server admin short-circuits to an `owner` role.
2. `workspaceAccessMiddleware` runs `resolveViewer`, stamps the viewer on the request, and rejects an outright outsider. `requirePermission(cap)` and the server-scope `requireServerCapability(cap)` are the route gates that read it.
3. `PermissionRegistry.can(capability, viewer)` finds the capability's check and evaluates it against the viewer. An unregistered capability denies by default.

Each capability owns one pure check in `checks.ts`, a stateless const object. Plugins register their own checks on the same registry, so adding a capability never edits an existing one.

### Capability matrix

Workspace roles resolve from membership. `admin` is the server role, which short-circuits to an `owner` effectiveRole in any workspace, so an admin holds every role-based workspace capability below. `run.share` goes by authorship instead.

| Capability | owner | maintainer | guest | Notes |
|---|:--:|:--:|:--:|---|
| `server.write` | n/a | n/a | n/a | Server role `admin` only. Scaffolds a workspace. |
| `server.manage` | n/a | n/a | n/a | Server role `admin` only. Manages users and invites. |
| `handoff.read` | yes | yes | | Lists and reads proposals and clarifications. |
| `handoff.write` | yes | yes | | Applies, rejects, answers, skips, and defers them, and writes a proposal's merge suggestions. Also lets a person with no run write a proposal draft, while a run passes on its `skill.run`. Starting the ontology's merge skill takes this and `skill.run` for that skill, and only a run of it started for the proposal may write its suggestions. |
| `workspace.write` | yes | | | Edits PRODUCT.md, sources, and MCP servers, or deletes the workspace. |
| `workspace.manage` | yes | | | Members and roles, plus everyone's handoffs and conversations. |
| `history.write` | yes | | | Restores a past commit and manages tags. |
| `skill.run` | yes | maybe | maybe | Owner always. Otherwise the skill's `allowedRoles`, overridden per member by `skillOverrides`. |
| `run.share` | | | | Settled by authorship rather than role, so only whoever started the run may share it. |

Reading a workspace has no capability of its own. Any member may, and `workspaceAccessMiddleware` refuses everyone else.

## Boundaries

These are the rules for anyone editing server. They are enforced in review rather than by tooling.

- **Composition Only Here**: Infrastructure concretes are instantiated at the composition root, never inside a route or a service.
- **Routes Stay Thin**: A route validates input, calls one service, and shapes the response. Business rules live in core, not in the handler.
- **Adapters Implement Ports**: Every fs, git, or agent class satisfies an interface declared in core, so swapping one never touches the framework.
- **Errors Map at the Edge**: Domain code throws a `BraidError`, and the error middleware is the only place that turns it into an HTTP status.
- **Scope Through Middleware**: Workspace access is checked once in middleware, not re-derived inside each route.

## Dependencies

Server sits at the outer edge, above core and the plugin packages the coding preset bundles as defaults.

- **Depends On**: `@braidhq/core` and `@braidhq/schema`, `hono` for HTTP, `@ag-ui/core` and `@ag-ui/encoder` for the run wire, `simple-git` for history, and, only through the coding preset, the default plugin bundle of `storage-kuzu`, `agent-claude-code`, `ontology-ddd`, and `source-loader-*`. The kernel itself needs none of the plugin packages; they leave with the preset when it extracts. See Positioning.
- **Consumed By**: `cli` and the `desktop` Tauri shell, which run it as their backend.

## MCP Gateway

Nothing here implements MCP. An off-the-shelf translator, `openapi-mcp-gateway`, reads `/openapi.json` and re-exposes operations as tools. This server spawns it twice, for two different audiences.

### Per skill run

Skills run as coding-agent subprocesses and reach this server's REST API as MCP tools, not by curl. That gateway speaks stdio, is spawned per run and torn down with it, and is registered as `braid-core`. No long-lived process, no open port, no network auth to manage.

What it reads is not the whole spec. An operation declares which run categories may see it, beside the route it describes, and `GET /openapi/runs/:category/:form/openapi.json` serves the narrowed result, with each operation's summary folded into its description, since the gateway describes a tool by its description alone. An `ask` run is not asked to refrain from proposing, the proposal draft operations are not in the spec it is handed. An absent operation costs neither a place in the tool list nor the tokens to describe it. That route is public, since the gateway reads it before a run exists to authenticate as. This scopes what a run is offered, not what the API accepts.

SSE streams and the OAuth HTML callback are deliberately absent from the spec, they are not one-shot MCP tools. The `GET /openapi.json` test in `test/app.test.ts` pins that boundary.

### For a person's own client

Naming an authorization server also starts a long-lived gateway over streamable-http, reachable at `<BRAID_API_URL>/braid/mcp`. It outlives every run, because the caller is someone's own MCP client rather than a skill this server spawned.

It answers on this server's own port. The gateway binds loopback and this server forwards to it, so a deployment exposes one address, one port, and one certificate. Set `BRAID_MCP_ENABLED=false` to turn it off.

That endpoint is read-only, and much narrower than the spec. An operation is a tool only if its route carries `x-mcp-integration`, since the gateway runs with `annotated_only`. Six operations carry it today, which are the workspace list, node search, a single node, a node's neighbourhood, the edge list, and the ontology. Everything else stays invisible, including proposals, clarifications, invites, and everything under `/admin`. `test/routes/mcpToolSurface.test.ts` asserts that set exactly, so widening it is a decision someone makes on purpose.

The marking lives beside the route it describes rather than in an allowlist somewhere else, which is what stops the two drifting.

### Why it needs an authorization server

The endpoint only starts when `BRAID_OIDC_ISSUER` names one. The gateway holds no credential of its own. It validates the caller's token against that issuer, then exchanges it (RFC 8693) for one whose audience names this API, so the person behind an MCP call is the same person the run history records.

Two things the authorization server has to supply. Tokens it mints for the endpoint must carry an `email` claim, since that is what matches a caller to a Braid user record, and the exchanged token's audience must name this API. Neither is automatic: on Keycloak both come from audience and attribute mappers on a client scope, and Keycloak reads the `audience` parameter rather than RFC 8707's `resource`, so the generated config sends both spellings.

Who may call it is decided at the authorization server, as for the browser sign-in. Revoke a person there, and their tokens stop being minted. Deleting their Braid user does not keep them out, since the next sign-in creates the record again.

There is no static-token fallback on purpose. One token shared by every caller would land every MCP call here under a single identity, which is exactly what per-user attribution rules out. A deployment without an authorization server gets no endpoint rather than an anonymous one, and says so in the log at boot.

The generated config lands at `$BRAID_HOME/mcp-gateway.yaml`, rewritten on every boot. Credentials stay in the environment and appear in the file only as `${...}` references, so the file is readable without being a secret.
