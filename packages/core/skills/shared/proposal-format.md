# Proposal Format

How a skill writes a proposal and decides what goes in it. Every field, and what each is for, is in the MCP tools' `inputSchema`, so nothing about a field's shape or its allowed values is repeated here. What this doc covers:

- How a proposal is written, as a draft filled in pieces and then submitted.
- Which entry to lead `sourceReferences` with, which is a judgement no schema can make.
- What the server checks before it stores a proposal.

Which types and statuses exist comes from the active ontology. Pull the current set from the `braid-core` ontology-fetch capability, since `OntologyTypeValidator` rejects a value that is not in it. For the `DriftIssue` judgement rules, see `drift-detection.md`. For content rules (description length, name format, rationale structure), see `content-conventions.md`. For per-ontology id prefix conventions and per-type description aspects, see the active ontology's `concept.md` at `$BRAID_ONTOLOGY_REFERENCE/concept.md`. For the server-side validators that check every write to a draft, see `validator-rules.md`.

## Evidence

`EvidenceValidator` (in `validator-rules.md`) requires *some* evidence on a node: at least one `sourceReferences` entry, or a non-empty `missingRoles`.

### Picking sourceReferences

A node usually has more than one place it could cite, spread across the workspace's declared source roles and often several files within one role. All of them are valid evidence, but order matters.

**Lead with the most representative entry for this node's type**: the file that most directly *defines* or *invokes* the thing the node names. Then list supporting refs in decreasing specificity. For example:

- A node naming a **definition** (a type, a model, a schema, an invariant): lead with the file holding the canonical declaration; UI bindings, consumers, and prose mentions follow.
- A node naming an **action** or **moment** (a request that changes state, an event emitted, a reaction): lead with the entry point that handles or emits it; supporting layers (validators, UI dispatchers, downstream subscribers) follow.
- A node naming a **role**: lead with where the role's identity / scope is defined; the places it's consumed follow.

Source role is **not** a fixed order. Lead with whichever role genuinely defines the node today: when only one role carries it, that role leads; when several align, lead with whichever is more concrete for that node's type. Apply the same principle inside one role too (e.g. a handler before its tests, a model before its migrations).

The order is consumed by Studio's detail panel and the document forms as "the link a reader should click first." Drift detection treats every entry equally regardless of order.

## Edges

`StructuralValidator` (in `validator-rules.md`) enforces that an edge's endpoints are types the ontology allows for that edge type, on both ends.

## Writing in Pieces

A proposal is written as a draft, a change at a time, and submitted once. Nothing sent into a draft needs sending again, so a correction costs only the change it corrects.

1. **Open**: call the `braid-core` draft capability with the `rationale`, plus any `externalReferences` and `clarificationId`. It returns the draft's id, which the proposal keeps. A run holds one draft, and files one proposal.
2. **Put**: add changes with the put capability, in batches of whatever size reads well. Each change is one node or one edge, held under its id, so give every new node and edge an `id` you can name later. Send a new node and the edges that need it in the same call.
3. **Correct**: to change something already put, put it again. The new change replaces the old one for that node or edge. To take one out, drop it by its key, `node:<id>` or `edge:<id>`, and drop a node together with the edges that need it.
4. **Rationale**: change it with the update capability whenever the draft's scope shifts.
5. **Submit**: call the submit capability once, when the draft holds everything. A draft left unsubmitted when the run ends is discarded, and none of it reaches review.

Every put and drop is checked against the graph as it would stand with the draft applied. A write that would leave an error is refused whole and changes nothing, and its `issues[]` name the node or edge at fault. Fix those changes and put only them. A write that succeeds returns the warnings on what it touched. Fix them by putting that node again, or say in the `rationale` why one stands.

Read the draft back with the get capability only when what it holds is no longer in front of you. There is no cap on how many changes a draft holds.
