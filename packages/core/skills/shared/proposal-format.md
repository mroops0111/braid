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
2. **Put**: add changes with the put capability, in batches of whatever size reads well. Each change is one node or one edge, so a bulk operation is sent as its singular changes. Every new node and edge carries its own `id`, which later changes and drops name it by. Send a new node and the edges that need it in the same call, and change any one node or edge at most once per call.
3. **Correct**: to correct a node or edge you added or removed, put it again, and the new change replaces the old. An update to something the draft already adds or updates is merged into that change, as applying both in turn would. An update to something the draft removes is refused, so drop the removal first. To take a change out, drop it by its key, `node:<id>` or `edge:<id>`, together with the edges that need it.
4. **Rationale**: change it with the update capability whenever the draft's scope shifts.
5. **Submit**: call the submit capability once, when the draft holds everything and validation finds no error in it. If you decide to raise a question or stop instead, discard the draft with the discard capability. A draft still holding changes when the run ends is discarded, the run is recorded as failed, and none of the draft reaches review.

Every put and drop is checked against the graph as it would stand with the draft applied.

- **Refused**: a write that would leave an edge without one of its ends is refused whole and changes nothing. So is an edge change the draft's own removal of one of its nodes would undo (`draft.edge-to-removed-node`), and one that breaks a rule of the call itself, such as the same target changed twice in one call. The refusal's `issues[]` say why, and a `structural.preview-failed` issue names the missing node or edge in its message rather than in `nodeId` or `edgeId`.
- **Kept**: anything else validation finds, error or warning, is kept with the draft and returned on the changes it concerns, along with any issue the write newly caused elsewhere in the draft. An error the graph already held comes back on the draft's first write, since it blocks the submit too. Fix an error by putting that node or edge again, since submitting is refused while one remains. A warning may stand, and the `rationale` says why.

Read the draft back with the get capability only when what it holds is no longer in front of you. There is no cap on how many changes a draft holds.
