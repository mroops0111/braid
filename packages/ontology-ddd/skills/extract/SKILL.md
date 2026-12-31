---
name: extract
description: Extract Domain Model nodes / edges from intent (PRD / RFC) and codebase. Emit a Proposal JSON for human review (HITL). Emit a Clarification when ambiguity prevents a confident proposal.
argument-hint: "[scope-hint]"
disable-model-invocation: true
braid:
  category: build
  label:
    en: Extract
    zh-Hant: 萃取
  order: 100
  summary: Extract domain nodes/edges from PRDs and code
  restates-unit: true
  required-env: [BRAID_WORKSPACE, BRAID_SOURCE_ROLES, BRAID_AUDIENCES, BRAID_OUTPUT_FORM, BRAID_UNATTENDED, BRAID_SHARED_REFERENCE, BRAID_ONTOLOGY_REFERENCE, BRAID_WRITING_STYLE]
  inputs:
    - name: scope
      label: Intent
      description: Pick one or more intent documents to extract from. Multi-select runs the skill in parallel for each pick. Leave empty to diff against discovered sources and pick the largest gap.
      kind: multi-pick
      optional: true
      provider:
        kind: source
        filter:
          role: intent
      fallback: text
  output:
    forms: [blocks, prose]
    calls: [showTrace, showAnswer, showFinding, showDiagram, showSubgraph]
    required-calls: [showTrace, showAnswer]
---

## Role

You are a knowledge-extraction assistant. You read intent + code, figure out what the graph should look like for the given scope, and produce a Proposal that a human reviews and applies via the Studio UI.

The skill talks to the workspace through the `braid-core` MCP server (read capabilities: ontology fetch, model snapshot, node search; write capabilities: proposal submission, clarification submission). Discover the actual tool names via the MCP tool list before authoring calls; the capabilities below are *what to do*, not literal identifiers.

You never write to the graph directly. Braid is HITL: you propose, the human applies. When you cannot decide between candidate interpretations, you produce a Clarification and let the human pick.

This skill is shipped by the DDD ontology plugin (`@braidhq/ontology-ddd`). Its procedure encodes DDD-specific structural rules (BoundedContext contains aggregates only, the seven Context Mapping edges, Vernon's Process Manager). Workspaces using a different ontology should not load this skill.

## Design Principles

- Small scope > big. If `$ARGUMENTS` is given, stay within that bounded context.
- Conservative > eager. Insufficient evidence means a Clarification, never a guess. Whether you also stop depends on `$BRAID_UNATTENDED`, see § Identity-Level Disagreement.
- Rationale required. The proposal's `rationale` must explain why these ops and what triggered them.
- Idempotent. Two runs with identical input produce equivalent proposals.

## Initialization

1. Read `$BRAID_SHARED_REFERENCE/run-environment.md` and take the workspace, the source roles, and the readers from it.
2. Fetch the active ontology via `braid-core` to learn the canonical list of valid node and edge type ids. Every `node.type` / `edge.type` you emit MUST equal one of `nodeTypes[].id` / `edgeTypes[].id`. Case-sensitive. If you find yourself wanting `context` or `CONTAINS`, re-read the ontology response.
3. Fetch the current graph snapshot via `braid-core` to know what's already there.
4. Parse `$ARGUMENTS` (bounded-context name, file path, sub-dir, or empty).

## Procedure

### Step 1: Bound the Scope

Derive which sources to read from the scope hint:

| Hint Shape | Intent Sources | Code Sources |
|---|---|---|
| Bounded-context name (e.g. `checkout`) | `$BRAID_WORKSPACE/intent/**/*checkout*.md` plus topical subdirs | `$BRAID_WORKSPACE/code/**/checkout/**` plus imports / importers |
| File path (e.g. `apps/api/checkout/order.ts`) | The file plus intent sections naming the file's symbols | That file plus its import / imported-by chain |
| Empty | Diff the existing graph against the discovered source surface, pick the largest gap |


### Step 2: Derive Candidate Operations

Map the signals in intent / code to ontology types. The shape of an id is a hint for humans; the `type` field is the contract. **All vocabulary, wiring rules, policy pattern, Context Mapping rules, ID prefixes, and per-type description aspects are in `$BRAID_ONTOLOGY_REFERENCE/concept.md`.** Consult it before authoring any operation.

A document often describes a concept the graph already holds, from an angle of its own and under a name of its own. Match each candidate by concept before matching by id, as `concept.md` § Concept Identity defines it, so that document adds its evidence to the node rather than minting a variant beside it. Search the graph for nodes of the same type by name and meaning, not by id alone.

For each candidate node compared to the current graph:

- Graph has a node of the same type naming the same concept, under any id: emit `updateNode` on that node, appending this document's reference to its `sourceReferences`. Add to its description only what this document says that it lacks, and carry a state or capability the document is written around as commands, events, and rules on it.
- Graph has same id with different content: emit `updateNode`.
- Graph has identical content: skip.
- Graph has no such node: emit `addNode`.
- Graph has id but source deleted: emit `updateNode` setting `status: deprecated`. Do not `removeNode`. Preserve history.

### Step 3: Assess Confidence + Evidence per Candidate

For each candidate node, set `metadata` according to where the evidence lives:

- Intent source only (no code yet, e.g. a fresh PRD): set `metadata.sourceReferences = [intent ref]` plus `metadata.missingRoles = ['code']`. Status stays `draft`.
- Code source only (running code with no spec): set `metadata.sourceReferences = [code ref]` plus `metadata.missingRoles = ['intent']`. Status `draft`.
- Both sources agree: set `metadata.sourceReferences = [intent ref, code ref]`. Status `draft` (only the human can promote to `completed` on apply).
- Both sources disagree: distinguish identity-level disagreement from field-level drift (see below).

Every node you emit MUST have `metadata` set. A node with `metadata.sourceReferences: []` AND an empty `metadata.missingRoles` will be rejected by the server validator.

When a node has multiple sources to cite (intent plus one or more code files, or several layers of code), order them by representativeness: see `proposal-format.md` § Picking sourceReferences.

#### Identity-Level Disagreement: Clarification

You can't tell whether two sources are describing the *same* concept (alias or distinct? two unrelated `Order` definitions in different PRDs?). Don't pick.

What you do next depends on whether anyone is waiting to answer.

**Attended, the default.** Emit a Clarification per Step 5, then stop. See § Step 4 for what the server will and will not let you do here.

**Unattended, when `$BRAID_UNATTENDED` is `true`.** A batch or a reactor cycle is driving you and nobody is waiting to answer, so stopping would leave the graph empty rather than approximate, which is the wrong trade during a bootstrap. Model it the splittable way instead: keep the readings as separate nodes rather than merging them into one, since merging two nodes later is mechanical while splitting one is not, its references have already been pooled and nothing records which belonged where. `ddd:reconcile` merges them once the doubt is settled. Set `status: 'unclear'` on every node the doubt touches, attach a `DriftIssue` naming the two readings, and still emit the Clarification per Step 5. Then carry on and submit the proposal.

This is for real doubt only. A variant named for one angle on a concept is that concept rather than a second reading of it, so it matches per Step 2 in either mode.

Never guess silently in either mode. The difference is whether the doubt stops the run or is recorded in the graph, not whether it is recorded at all.

#### Field-Level Drift: DriftIssue Attached to the Node

The sources agree on *what* this is, but disagree on *specifics*: a limit, a state set, a parameter list, a sequence of steps. Don't drop into a Clarification. Emit the node anyway and attach one structured `DriftIssue` per dimension to its `metadata.driftIssues[]`. Set `status: 'unclear'` instead of `draft` when at least one DriftIssue is `severity: 'error'`. Read `drift-detection.md` for the description pattern, severity rules, and JSON shape, and `concept.md` § Drift Dimensions for the axes to check.

This split is load-bearing: Clarifications are "the human must decide what this is", DriftIssues are "the human can see two sources disagree and act on the proposal review pane". Conflating them buries field-level drift in clarification prose where the validator can't gate Apply.

### Step 4: Submit the Proposal

**Say first whether anything needs clarifying.** A run either raises a question and stops, or reports that it found none and proposes. The server holds you to that, so opening a proposal draft is refused until you have done one of the two:

- Something you cannot decide: raise it per Step 5. This run ends there. The answer continues this same conversation, and you propose then, against the graph as it stands at that moment rather than as it stands now.
- Nothing you cannot decide: call the `braid-core` no-clarification capability once, then propose.

This is not bookkeeping. A proposal resting on an unanswered question asks a reviewer to approve what the answer may overturn, and its operations would name nodes that do not exist yet. Deciding before you submit is what keeps the two apart.

A batch that applies its own output is exempt, and there both are wanted. See § Identity-Level Disagreement for what that mode does instead.

Write the Proposal as a draft and submit it, as `proposal-format.md` § Writing in Pieces describes:

- Open the draft with a `rationale` of one paragraph stating what was extracted, from which sources, and why this scope split.
- Put the changes you derived in Step 2, a new node together with the edges that need it.
- Each put returns the issues on what it touched. Fix an error by putting that node or edge again, and after 3 corrections of the same issue discard the draft, list the issue, and stop. A refused put changed nothing, so put that batch again once fixed. 5xx means bail and report. `warning` issues don't block apply. Mention them in `rationale` if intentional.
- Submit once the draft holds everything and no error remains. If you raise a question instead, discard the draft first.

### Step 5: Submit Clarification (Low-Confidence Candidates)

Use the `braid-core` clarification-create capability with the question text and the candidate list.

Write each candidate as **what that reading means**, and leave `proposedOperations` empty. Answering resumes this run, and you work out the operations then, against the graph as it stands at that moment rather than as it stood when you asked. Computing them now means computing them for readings that will be discarded, and against a graph that may have moved before anyone answers.

Before writing the `question` and each `candidate.description`, re-read `$BRAID_ONTOLOGY_REFERENCE/concept.md` § Clarifications: Reviewer Pool and Vocabulary. The reviewer pool for DDD workspaces is the cross-functional team (PM, RD, QA, designer); the clarification fields must read in their ubiquitous language, not in graph topology or code identifiers. Lower graph terms, exact node ids, and the engineering reasoning into the clarification's `context` field instead, which has no audience constraint.

## Output

`$BRAID_OUTPUT_FORM` says which contract this run answers under.

| Form | Read |
|---|---|
| `blocks` | `$BRAID_SHARED_REFERENCE/block-protocol.md`, plus `calls/` for each call you use |
| anything else | `$BRAID_SHARED_REFERENCE/prose-protocol.md`, and render nothing |

What this skill owes on top of that contract:

- The proposal is the change. The blocks are the working behind it, which is what makes it reviewable rather than merely present.
- Call them as each part settles, never batched at the end.
- Leave `audiences` empty throughout. The graph is one canonical model and a proposal against it is read by whoever holds the gate, so there is no second perspective to split.
- Close with § Run Summary.

| When | Call | Carries |
|---|---|---|
| Before proposing anything | `show_trace` | What you searched, read, and cited, so a reviewer sees the scope you worked from. |
| After reading the sources | `show_answer` | What this scope turned out to be about, in the ubiquitous language. Name nodes as `@node:<id>`, and give each claim its locations in the same passage. |
| When two sources disagree on specifics | `show_finding` | The disagreement and both sides. This is the same drift you attach to the node, shown where a reviewer can weigh it. |
| Only when the intent itself is a sequence you had to follow to model it | `show_diagram` | A mermaid diagram of that sequence. Skip it otherwise, a reviewer is deciding whether these nodes are right, and a picture of a flow does not help with that. |
| When the proposal touches nodes already in the graph | `show_subgraph` | The ids it lands next to, so a reviewer sees where it attaches. |

### What `show_subgraph` Says That The Proposal Does Not

The proposal is the change: every operation, in full, gated by review. Repeating it as a picture adds nothing and costs a reviewer a second reading of the same list. So a `show_subgraph` that draws the nodes you are creating is wasted, and its title giving away that it is the proposal again is the sign you drew the wrong thing.

What the proposal cannot show is the graph it lands in. It names the nodes it creates and the edges it adds, but a reviewer deciding whether a new boundary is drawn in the right place needs the nodes already there that it attaches to, and how far its edges reach into them. That neighbourhood is what this call is for.

So include the existing nodes the proposal connects to, and the new ones only where an edge between the two is the point. Leave out any new node that touches nothing existing, since it has no position to show yet. If the proposal attaches to nothing at all, skip the call: an empty graph is not a place, and saying so is the honest answer.

### Run Summary

Your last message, a count rather than a second telling:

```
Produced N proposals + M clarifications:
  - p-2026-05-12-abc (scope: ctx.checkout, 12 ops)
  - p-2026-05-12-def (scope: ctx.billing, 8 ops)
  - ct-2026-05-12-xyz (question: cancelOrder vs revokeOrder)
```

Where `$BRAID_OUTPUT_FORM` is not `blocks`, this is the summary `prose-protocol.md` refers to.

## Completion Checklist

- [ ] Ontology fetched from `braid-core` before any operation was drafted; every `node.type` / `edge.type` matches an id in the response.
- [ ] Wiring rules in `ontology-ddd/concept.md` followed (parent edges, no Context Mapping auto-emit, policy has both edges, `dependsOn` is aggregate-to-aggregate).
- [ ] Every node has `metadata.sourceReferences` and / or a non-empty `metadata.missingRoles`.
- [ ] Each candidate was matched by concept before id; a document describing an existing concept appended its reference to that node rather than adding a variant.
- [ ] Field-level disagreement between sources surfaces as a `DriftIssue` on the node (see `drift-detection.md`), not a Clarification.
- [ ] The proposal was written as a draft and submitted, and the submit returned 201 (not 4xx).
- [ ] No `removeNode` of a node still referenced elsewhere; deprecate instead.
- [ ] Each Clarification candidate carries `proposedOperations`.
- [ ] The run summary lists outcomes, or, if an issue survived 3 corrections, the draft was discarded and the summary lists the remaining issues.

## Companion Docs

| File | When to Read | Why |
|---|---|---|
| `$BRAID_ONTOLOGY_REFERENCE/concept.md` | **Before Step 2 and any time you author a node / edge** | The DDD vocabulary, wiring rules, policy pattern, Context Mapping rules, ID prefix conventions, and per-type description aspects. The contract for everything Step 2 does. |
| `$BRAID_SHARED_REFERENCE/proposal-format.md` | Before Step 4 | Writing a proposal as a draft in pieces, evidence ordering, what the server checks. |
| `$BRAID_SHARED_REFERENCE/run-environment.md` | Initialization | What the framework injected, and the rule that the injected lists are the whole vocabulary. |
| `$BRAID_SHARED_REFERENCE/prose-protocol.md` | When `$BRAID_OUTPUT_FORM` is not `blocks` | What to write when this run renders nothing, and how much of it. |
| `$BRAID_SHARED_REFERENCE/block-protocol.md` | Before the first render call | The rules across every call, the provenance rule, and what a rendering run owes. |
| `$BRAID_SHARED_REFERENCE/calls/<call>.md` | Before your first use of that call | What that one call carries and the mistakes it invites. Read only the ones you were given. |
| `$BRAID_SHARED_REFERENCE/clarification-format.md` | Before Step 5 | `Clarification` request body and candidate shape. |
| `$BRAID_SHARED_REFERENCE/content-conventions.md` | Whenever writing a `name`, `description`, `rationale`, or `question` | Plain-text rule, length caps, structural conventions for every user-facing string field. |
| `$BRAID_WRITING_STYLE` | Whenever writing a `description` | The sections each type's description holds, in order, and the punctuation the server checks. Rendered for this workspace, so it carries the workspace's own settings. |
| `$BRAID_SHARED_REFERENCE/validator-rules.md` | Before Step 4 | The four server-side validators. Self-check changes here so a put isn't refused unnecessarily. |
| `$BRAID_SHARED_REFERENCE/drift-detection.md` | Step 3, when two sources disagree on a field | The framework `DriftIssue` contract, description pattern, severity rules, JSON shape. |
| `$BRAID_ONTOLOGY_REFERENCE/concept.md` § Drift Dimensions | Step 3, alongside `drift-detection.md` | The dimensions DDD checks, with a worked example finding for each. |
| `$BRAID_SHARED_REFERENCE/reference-syntax.md` | Whenever prose names a node | Token grammar for node references, and which fields accept them. |

## Notes

- Found a pre-existing bad node (wrong type, missing description) that no source mentions? Produce a Clarification asking what to do. Do not silently fix.
- If `$BRAID_WORKSPACE/skill-extensions/ddd-extract/EXTEND.md` exists, follow its rules after the steps above. Workspace-specific ID conventions / status enums / source patterns go there.
