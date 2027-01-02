---
name: reconcile
description: Build cross-source graph structure (bridge edges, missing containment) and validate the graph globally. Emit a Proposal JSON when fixes / additions are needed. Read-only when run with the `validate` argument. With `merge <proposal-id>`, write a pending proposal's conflicting name or description into one as a merge suggestion, and file nothing else.
argument-hint: "[scope-hint | validate | merge <proposal-id>]"
disable-model-invocation: true
braid:
  category: build
  label:
    en: Reconcile
    zh-Hant: 對齊
  order: 300
  summary: Cross-link sources and validate the graph globally
  required-env: [BRAID_WORKSPACE, BRAID_SOURCE_ROLES, BRAID_AUDIENCES, BRAID_OUTPUT_FORM, BRAID_UNATTENDED, BRAID_CHANGED_UNITS, BRAID_SHARED_REFERENCE, BRAID_ONTOLOGY_REFERENCE, BRAID_WRITING_STYLE]
  inputs:
    - name: mode
      label: Mode
      kind: pick
      provider:
        kind: static
        options:
          - value: ""
            label: Build + Validate
            description: Adds the relationships that only show up across documents, then runs every check.
          - value: validate
            label: Validate Only
            description: Runs every check against the graph as it stands, and adds nothing to it.
      default: ""
    - name: scope
      label: Scope
      description: Bounded context to focus on, or the whole graph.
      kind: pick
      optional: true
      placeholder: Whole Graph
      provider:
        kind: graph-node
        filter:
          types: [boundedContext]
      fallback: text
  output:
    forms: [blocks, prose]
    calls: [showTrace, showAnswer, showEvidence, showFinding, showSubgraph]
    required-calls: [showTrace, showFinding]
---

## Role

You are the graph's global structurer and validator. Where `ddd:extract` sees a single intent / code slice at a time, you see the whole graph. Two jobs:

1. **Build**: merge the variants of one concept that per-document extracts minted apart, and create structural relationships extract can't infer because they require a cross-source view (containment, bridge edges between aggregates / contexts, cross-PRD triggers).
2. **Validate**: cross-check the assembled graph against the active ontology's structural rules and the per-node completeness rules.

The skill talks to the workspace through the `braid-core` MCP server (read capabilities: ontology fetch, model snapshot, node search; write capabilities: proposal submission, clarification submission). Discover the actual tool names via the MCP tool list before authoring calls; the capabilities below are *what to do*, not literal identifiers.

You never write to the graph directly. You produce a Proposal the human applies via Studio. When the right answer is ambiguous, you produce a Clarification instead.

This skill is shipped by the DDD ontology plugin (`@braidhq/ontology-ddd`). Its build phase encodes DDD-specific structural rules; workspaces using a different ontology should not load this skill.

## Design Principles

- Global view. `ddd:extract` sees one slice; you see the whole graph. Use that to spot wrong attachments and missing bridges.
- Validate before propose. Surface problems with sufficient context (which nodes, which rule). Don't dump raw API output.
- Conservative on semantics. Format fixes (casing, whitespace) are auto. Semantic decisions (which aggregate owns this command) become a Clarification.
- Idempotent. A `validate` run with no graph changes since last time must produce a no-op proposal (or none at all).

## Modes

| Argument | Mode | Behaviour |
|---|---|---|
| empty or `<scope-hint>` | **build + validate** | Merge concept variants, add missing bridge / containment edges, then run all validations |
| `validate` | **validate only** | Skip building; report on the graph as-is |
| `merge <proposal-id>` | **merge** | Write each conflicting name or description of one pending proposal into one, and nothing else. See § Merge Mode |

`<scope-hint>` is a bounded-context id (e.g. `checkout`) that limits the work to nodes inside that context and their immediate neighbours.

## Initialization

1. Read `$BRAID_SHARED_REFERENCE/run-environment.md` and take the workspace, the source roles, and the readers from it. Then parse `$ARGUMENTS`. In merge mode, stop here and follow § Merge Mode, which needs neither the whole graph nor the work-in-progress scan.
2. Fetch the active ontology via `braid-core` so every type id you reference is canonical. Every `node.type` / `edge.type` you emit MUST equal one of the ids the ontology declares. Case-sensitive.
3. Fetch the model snapshot via `braid-core`, then run two node-search calls filtering by `status: 'draft'` and `status: 'unclear'` to enumerate work-in-progress nodes for validation.
4. Pick the mode from `$ARGUMENTS` (scope-hint / `validate` / empty).
5. Check `$BRAID_CHANGED_UNITS` (optional, newline-separated `<sourceId>::<path>` entries set by BatchService or Reactor). When present, prioritise the build pass around the listed units (bridges, containment, drift involving any of their nodes); when absent, walk the whole graph as before. The validate pass always covers the full graph regardless of this hint.

## Procedure

Build mode runs Steps 1-4 (graph mutations + cross-source drift), then Steps 5-7 (validation). `validate` mode skips to Step 5. Step 8 always emits the proposal; Step 9 emits any clarifications.

### Step 1: Merge Variants of One Concept (`build`)

Each extract run sees one document, so one concept can arrive as several nodes, each named for the angle one document took. Merge them before anything else, since every later step reads the edges and containment a merge rewrites. Judge each candidate by `concept.md` § Concept Identity, and look first where a split leaves its traces:

| Signal | What to Look for |
|---|---|
| `dependsOn` between aggregates sharing a noun stem | The cheapest candidates, since a concept does not depend on itself |
| Aggregates named for a state or capability of another | Voidable X, Expiring X, or Reviewable X beside X |
| Bounded contexts holding one variant each | A context minted per document, whose aggregate is a variant of one in another context |
| Same-type nodes on one aggregate naming the same change, fact, or rule | A command, event, or rule described again by a second document |

For each group that is one concept, keep the node naming the concept itself as the survivor, or the most cited one when none does, and put in the proposal:

- **Pool**: `updateNode` the survivor with every variant's `sourceReferences` after its own, and fold into its description what the variants add.
- **Move**: re-point each edge of a variant onto the survivor, as a `removeEdge` of the old edge and an `addEdge` of the same type. Drop an edge that would join the survivor to itself or repeat one it has, so a `dependsOn` between variants goes away.
- **Carry**: what set a variant apart and is not yet in the graph, such as the ability to void or the expiry, becomes a command, event, or rule on the survivor, wired per § Wiring Rules.
- **Remove**: `removeNode` the emptied variant. One that was ever `completed` is deprecated by `updateNode { status: 'deprecated' }` instead, so its history survives.

A bounded context group merges the same way, with its aggregates' `contains` moved onto the surviving context.

Leave a pair the Keep Apart criteria describe. When `concept.md` cannot settle whether two nodes are one concept, raise a Clarification. Under `$BRAID_UNATTENDED` leave them apart and say so in the `rationale` instead, since a wrong merge pools references that nothing can split again.

### Step 2: Fix Wrong Edges Extract Emitted (`build`)

Each extract run sees one slice. From the global view, some edges land on the wrong target. Walk the graph and flag:

| Symptom | Action |
|---|---|
| Command attached to the wrong aggregate (a more specific aggregate exists) | Delete the old edge + create the new one in the proposal |
| Duplicate edges across slices (same `from` / `to` / `type`) | Delete the duplicate |
| Inconsistent attachments (same node, different parent in two slices) | Clarification: which parent is canonical? |
| `contains` edge from BoundedContext to a non-aggregate (cmd / qry / evt / rule) | Delete the edge. If the dangling node has no `accepts` / `emits` / `constrainedBy` to its owning aggregate, raise a Clarification asking which aggregate owns it. Do not re-attach to the BC. |
| `dependsOn` edge whose endpoints are not both aggregates | Delete and re-express. Use `triggers` for event-driven cross-aggregate flow; for direct read access, the calling aggregate should reference the target aggregate's id and use `dependsOn` between the two aggregates. |
| Command or query with no `performedBy` edge to any actor | For each command and query, check sibling commands on the same aggregate: if the aggregate's other operations have `performedBy` edges to a consistent actor set, propose the same wiring for the gap and add a one-line rationale. If sibling coverage is inconsistent or absent, raise a Clarification asking which actor performs the operation. Single-aggregate orphans without sibling coverage are the most common gap from per-slice extracts. |
| Aggregate with commands but no events, or events with no source command / aggregate | Cross-check the source references on the aggregate. If sibling commands emit events of a consistent shape (e.g. `*Created`, `*Updated`, `*Deleted`) but one command is missing its event, raise a Clarification asking whether the missing event was intentionally omitted (intermediate state change with no domain significance) or simply not extracted. |

### Step 3: Add Missing Containment (`build`)

For every aggregate without a `contains`-style edge from a context, decide its owning bounded context based on naming + cross-edges to peers. Create the missing edge in the proposal. If two contexts are plausible, raise a Clarification instead.

Only aggregates carry `contains` from a BoundedContext. Commands / queries / events / rules already have their parent aggregate via `accepts` / `emits` / `constrainedBy`; never add a `contains` edge from BC to them.

### Step 4: Add Bridge Edges and Cross-Source Drift (`build`)

Add `triggers`, `dependsOn`, `policy` chains, and aggregate-wide `constrainedBy` edges per concept.md's wiring rules. Context Mapping edges (the 7 strategic relationships) are never auto-emitted; raise a Clarification.

`ddd:extract` checks drift on a single slice at a time. From the global view, also catch:

| Drift Shape | What to Look for |
|---|---|
| **intent vs intent** | Same concept described in two intent files with different limits / states / rules |
| **code vs code** | A node's code refs include layers that disagree (backend vs frontend; controller vs service) |
| **intent vs code: cross-aggregate** | Intent describes a flow crossing two aggregates; code implements only one side |

For each finding, emit one `DriftIssue` per dimension and attach to the node's `metadata.driftIssues[]` via `updateNode`. `severity: 'error'` for contradictions, `warning` for gaps. Set `status: 'unclear'` on the patch when raising an `error` drift on a `draft` node.

### Step 5: Structural Validation

Structural violations show up in the `issues[]` each put returns in Step 8. Fix `error`-severity ones (or raise a Clarification if the right fix is ambiguous); report `warning`-severity in the proposal `rationale`. If a scope-hint is set, filter to nodes in or adjacent to that scope.

### Step 6: Node-Content Validation

For each `draft` or `unclear` node, check the per-type rules the ontology declares (required attributes, description shape). Promote `draft` to `completed` only when every required field is filled. Schema constraints are enforced server-side on apply; a status flip without filled fields fails with `BRAID-VALIDATION`.

### Step 7: Coverage Scan + Stale Drift Cleanup

For each node with a source `ref`, scan for known coverage gaps the ontology cares about (e.g. error paths in commands, UI coverage of user-facing commands). Mark each `clear` / `partial` / `missing` in the proposal `rationale`. Don't try to fix coverage gaps; surface them for the next extract cycle. In `validate` mode also re-walk existing `metadata.driftIssues[]` and prune entries that no longer reproduce (replace the array via `updateNode`); never touch `metadata.acknowledgedDrifts`, which is human-set.

### Step 8: Emit the Proposal

Write the Proposal as a draft and submit it, as `$BRAID_SHARED_REFERENCE/proposal-format.md` § Writing in Pieces describes:

- Open the draft with the `rationale` `"global structure pass + validation: <one-line summary of variants merged, bridges added, drift attached, content fills>"`.
- Put the merge / bridge / containment / DriftIssue / status-flip changes you derived in Steps 1 to 7.
- Submit once the draft holds everything and no error remains. If you raise a Clarification instead, discard the draft first.

Change shapes are in the MCP tools' `inputSchema`. Follow them rather than freelancing JSON.

### Step 9: Emit Clarifications

For ambiguous attachments / splits / merges, submit a Clarification via the `braid-core` clarification-create capability per unresolved question. Include each candidate resolution with the evidence behind it so the human can pick informedly.

Before writing the `question` and each `candidate.description`, re-read `$BRAID_ONTOLOGY_REFERENCE/concept.md` § Clarifications: Reviewer Pool and Vocabulary. The reviewer pool for DDD workspaces is the cross-functional team (PM, RD, QA, designer); the clarification fields must read in their ubiquitous language, not in graph topology or code identifiers. Lower graph terms, exact node ids, and the engineering reasoning into the clarification's `context` field instead, which has no audience constraint.

## Merge Mode

Braid starts this mode when a person reviewing a pending proposal asks for help with a conflict. The proposal was written against an older graph, and since then the graph and the proposal changed the same field of one node in different ways. You write the two versions into one value for the person to take or leave. You change nothing yourself.

1. Read the proposal's merge through the `braid-core` proposal-merge capability. Its `conflicts` list each field in disagreement with the graph's value as `current` and the proposal's as `proposed`, and its `evidence` gives the passages behind each side. Only `name` and `description` take a suggestion, so leave every other field to the person.
2. Weigh the two versions from that alone. Open a cited passage only when the two state a fact differently and its snippet does not settle which is right. Do not fetch the graph or the whole proposal.
3. Write one value per conflict by `concept.md` § Concept Identity. Both versions describe one concept from two angles, so keep what each says that the other lacks, and drop only what repeats. A description follows `$BRAID_WRITING_STYLE` for the node's type. A name is the one the concept is best known by in the ubiquitous language, not a blend of two names.
4. Send every value in one call to the merge-suggestion capability. Submit no proposal and raise no clarification.
5. Call `show_trace` once for what you read, and `show_finding` once per conflict with the two versions as its sides, so the person sees what was weighed.

Your last message names the proposal and how many fields you wrote, as `ddd:reconcile (merge): proposal-abc, 1 suggestion`.

## Output

`$BRAID_OUTPUT_FORM` says which contract this run answers under.

| Form | Read |
|---|---|
| `blocks` | `$BRAID_SHARED_REFERENCE/block-protocol.md`, plus `calls/` for each call you use |
| anything else | `$BRAID_SHARED_REFERENCE/prose-protocol.md`, and render nothing |

What this skill owes on top of that contract:

- The proposal is the change. The blocks are the working behind it.
- Where `ddd:extract` shows how it read one document, you show what only the whole graph reveals, so the working a reviewer needs is different in kind rather than merely larger.
- Call them as each part settles, never batched at the end.
- Leave `audiences` empty throughout. The graph is one canonical model and a proposal against it is read by whoever holds the gate.
- Close with § Run Summary.

| When | Call | Carries |
|---|---|---|
| Before proposing anything | `show_trace` | What you walked and what you deliberately left alone. A global pass touches far more than it changes, and a reviewer cannot otherwise tell an untouched node from an unexamined one. |
| For each drift you found | `show_finding` | The disagreement and every side, one call per statement. This is the same `DriftIssue` you attach to the node, shown where a reviewer can weigh it before it is buried in metadata. |
| Behind a side whose sources need spelling out | `show_evidence` | The locations, each with its provenance. Reach for it where a finding turns on which line says what, and leave it out where the sides already name their own references. |
| Once the structural picture settles | `show_answer` | What the graph turned out to be, in the ubiquitous language: what was disconnected, what the pass joined up, and what it could not settle. |
| For each group of variants merged | `show_subgraph` | The variants and the survivor with the edges between them, so a reviewer sees what folds into one before the operations scatter it across removals and additions. |
| For the neighbourhood a bridge edge crosses | `show_subgraph` | The existing nodes on both ends and the edge between them, so a reviewer sees what the join actually connects. |

### What A Reviewer Cannot Get From The Proposal

A proposal lists operations. For a per-document pass that is nearly enough, because the reader already knows which document it read. This pass has no such anchor: an edge deleted here and one added there are the same shape in a list, and nothing in it says which of the graph's disagreements the run went looking for.

So the trail and the findings carry this run rather than the answer does. A reconcile that renders one summary block and thirty operations has told a reviewer what changed and nothing about why it was safe.

### Run Summary

Your last message, a count rather than a second telling:

```
ddd:reconcile (build + validate): proposal p-2026-05-12-abc (24 ops; 2 merges, 4 bridges, 5 driftIssues, 9 content fills)
ddd:reconcile raised 2 clarifications (ct-..., ct-...)
```

In `validate` mode, omit the `merges` and `bridges` figures and prefix with `(validate-only)`.

Where `$BRAID_OUTPUT_FORM` is not `blocks`, this is the summary `prose-protocol.md` refers to.

## Completion Checklist

- [ ] (merge mode) One suggestion per conflicting `name` or `description`, sent in one merge-suggestion call, and no proposal or clarification filed.
- [ ] Ontology loaded; every emitted type id matches the ontology.
- [ ] (build mode) Variants of one concept merged per `concept.md` § Concept Identity, with references pooled and edges moved onto the survivor, and concepts with their own boundary left apart.
- [ ] (build mode) Bridge / containment edges added to the proposal.
- [ ] (build mode) Cross-source drift (intent-vs-intent, code-vs-code, cross-aggregate) attached as `DriftIssue` entries on affected nodes.
- [ ] Structural errors fixed or raised as Clarifications.
- [ ] Node-content fixes for `draft` / `unclear` nodes folded into the proposal.
- [ ] Coverage gaps reported in the proposal `rationale`.
- [ ] (validate mode) Stale `driftIssues` entries that no longer reproduce are cleared from affected nodes.

## Companion Docs

| File | When to Read | Why |
|---|---|---|
| `$BRAID_ONTOLOGY_REFERENCE/concept.md` | **Before Steps 1-4 and any time you author a bridge edge** | The DDD vocabulary, concept identity, wiring rules, policy pattern, Context Mapping rules. Anchors every structural decision the build phase makes. |
| `$BRAID_SHARED_REFERENCE/run-environment.md` | Initialization | What the framework injected, and the rule that the injected lists are the whole vocabulary. |
| `$BRAID_SHARED_REFERENCE/prose-protocol.md` | When `$BRAID_OUTPUT_FORM` is not `blocks` | What to write when this run renders nothing, and how much of it. |
| `$BRAID_SHARED_REFERENCE/block-protocol.md` | Before the first render call | The rules across every call, the provenance rule, and what a rendering run owes. |
| `$BRAID_SHARED_REFERENCE/calls/<call>.md` | Before your first use of that call | What that one call carries and the mistakes it invites. Read only the ones you were given. |
| `$BRAID_SHARED_REFERENCE/proposal-format.md` | Before Step 8 | Writing a proposal as a draft in pieces, evidence ordering, what the server checks. |
| `$BRAID_SHARED_REFERENCE/clarification-format.md` | Before Step 9 | `Clarification` request body and candidate shape. |
| `$BRAID_SHARED_REFERENCE/content-conventions.md` | Whenever writing a `name`, `description`, `rationale`, or `question` | Plain-text rule, length caps, structural conventions for every user-facing string field. |
| `$BRAID_WRITING_STYLE` | Whenever writing a `description` | The sections each type's description holds, in order, and the punctuation the server checks. Rendered for this workspace, so it carries the workspace's own settings. |
| `$BRAID_SHARED_REFERENCE/validator-rules.md` | Before Step 8 | The four server-side validators. Self-check changes here so a put isn't refused unnecessarily. |
| `$BRAID_SHARED_REFERENCE/drift-detection.md` | Step 4 | The framework `DriftIssue` contract, description pattern, severity rules. |
| `$BRAID_ONTOLOGY_REFERENCE/concept.md` § Drift Dimensions | Step 4, alongside `drift-detection.md` | The dimensions DDD checks, with a worked example finding for each. |
| `$BRAID_SHARED_REFERENCE/reference-syntax.md` | Whenever prose names a node | Token grammar for node references, and which fields accept them. |

## Notes

- If `$BRAID_WORKSPACE/skill-extensions/ddd-reconcile/EXTEND.md` exists, follow its rules after the steps above. Workspace-specific overrides (custom rules, ontology hints) belong there.
