# @braidhq/core

Braid keeps a product's intent and its code aligned by extracting both into one knowledge graph. `@braidhq/core` is the engine behind that graph. It holds the domain model, the services that build and review it, and the port interfaces the outside world plugs into.

## Role

Core is the framework layer every other package builds on. It owns the rules and leaves the plumbing to others.

- **The Model**: The knowledge graph as a domain aggregate, with the invariants that keep it valid.
- **The Flows**: Review, batch, and reactor services that turn agent output into committed graph changes, plus the view service that turns the graph back into something a person reads.
- **The Ports**: Interfaces for storage, agents, and history, implemented by sibling packages rather than here.

## Structure

The source is layered inward. Application and infrastructure depend on domain, and domain depends on nothing but schema.

```
src/
├── domain/
│   ├── model/
│   ├── hitl/
│   ├── plugin/
│   └── batch/, reactor/, skill/, source/, validation/, workspace/, ...
├── application/
└── infrastructure/
```

- **domain**: Entities, ports, and value objects, one folder per aggregate. Pure, with no I/O.
  - **model/**: The `Model` aggregate with its repository and serializer.
  - **hitl/**: `Proposal` and `Clarification` with their repositories, and the visibility rule they share. `ProposalDraft` is a proposal still being written, held by its own repository until it is submitted. Proposals and clarifications are handoffs, a point a run reached that only a person can settle, which is why one queue holds them and one permission covers them.
  - **plugin/**: Port interfaces for ontology, storage, agents, and loaders.
  - **validation/**: Pure graph invariants, such as evidence, orphan edges, and the ontology type and structural rules.
- **application**: Services that run one use case each, such as `HITLService`, `BatchService`, `ReactorService`, and `ViewService`.
- **infrastructure**: In-memory default adapters for the domain ports. Vendor adapters such as Kuzu live in sibling packages.

## Naming

Application code is named by role, so the suffix tells you what a file is before you open it.

- **`*Service`**: A class that orchestrates one domain concept's use cases, wired through a `Deps` object. This is the default shape (`HITLService`, `BatchService`, `WorkspaceBootstrapService`).
- **Pattern Nouns**: A reusable mechanism takes its pattern's name instead of `Service`. A pub/sub port is a `*Bus`, a concurrency primitive is a `*Lock`, and a driver of plugin or subprocess work is a `*Runner` (`WorkspaceEventBus`, `WorkspaceLock`, `SourceLoaderRunner`).
- **Ports**: An interface implemented in a sibling package is named for its role, never `Service` (`Repository`, `Clock`, `Digest`, `EventBus`).
- **Functions**: A stateless helper shared by more than one caller is a camelCase function, not a single-method class (`computeSourceDiff`, `enrichCommitAuthor`).

## Boundaries

These are the rules for anyone editing core. Inward Dependencies, Pure Domain, and In-Memory Entry are enforced by `no-restricted-imports` in `eslint.config.js`, and the rest in review.

- **Inward Dependencies**: `domain` imports neither `application`, `infrastructure`, nor any `@braidhq` package but schema. `application` imports no `infrastructure`.
- **Pure Domain**: `domain` imports no `node:` module, since it does no I/O.
- **In-Memory Entry**: in-memory adapters are reached through `@braidhq/core/in-memory` alone, never from `application` or the main entry.
- **Single Schema Source**: Every shape comes from `@braidhq/schema`. Core never redeclares a zod schema.
- **In-Process Only**: Core types describe behavior and internal state. A shape parsed from outside or shared as a wire contract belongs in schema, not here.
- **No Test Stubs in Production**: A missing implementation fails loudly through a `failing*` adapter, never a silent `null`.
- **Wiring Elsewhere**: Concrete adapters are selected at the server composition root, not inside core.

## Dependencies

Core sits one layer above `schema` and beneath everything that runs a workspace.

- **Depends On**: `@braidhq/schema` for types and validation.
- **Consumed By**: `server`, `sdk`, `cli`, and every plugin package such as `storage-kuzu`, `agent-claude-code`, `ontology-ddd`, and `source-loader-*`.
