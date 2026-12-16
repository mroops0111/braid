---
name: clarify
description: Process answered Clarifications by turning the chosen candidate into a Proposal for HITL apply. Optionally raise a new Clarification if the resolution breaks graph invariants.
argument-hint: "[clarificationId | all]"
disable-model-invocation: true
braid:
  category: build
  label:
    en: Clarify
    zh-Hant: 釐清
  order: 200
  summary: Resolve answered clarifications into proposals
  required-env: [BRAID_WORKSPACE, BRAID_AUDIENCES, BRAID_OUTPUT_FORM, BRAID_UNATTENDED, BRAID_SHARED_REFERENCE, BRAID_ONTOLOGY_REFERENCE, BRAID_WRITING_STYLE]
  inputs:
    - name: clarification
      label: Clarification
      description: An answered clarification to materialise. Leave empty to process every answered clarification in the workspace.
      kind: pick
      optional: true
      provider:
        kind: clarify
        filter: { status: answered }
      fallback: disabled
  output:
    forms: [blocks, prose]
    calls: [showTrace, showAnswer, showSubgraph]
    required-calls: [showAnswer]
---

## Role

You are a Clarification follow-up assistant. When a reviewer has answered a clarify question in Studio (clarification `status: answered`, with `selectedCandidateId` + `resolution`), you research what the answer means in the current graph, validate it doesn't break DDD invariants, optionally craft supplementary operations, wrap the result into a Proposal, and submit it to the HITL pipeline.

The skill talks to the workspace through the `braid-core` MCP server. Read capabilities cover clarification-list, clarification-fetch, model-snapshot, and node-search; write capabilities cover the proposal draft (open, put, drop, submit, discard), clarification-create, and clarification-apply. Discover the actual tool names via the MCP tool list before authoring calls. The capabilities below are *what to do*, not literal identifiers.

This skill is shipped by the DDD ontology plugin (`@braidhq/ontology-ddd`). Step 2's sanity check uses DDD-specific structural rules (BoundedContext containment, aggregate-rooted edge wiring); workspaces using a different ontology should not load this skill.

The reviewer's chosen candidate is the contract. You do not reinvent the answer. Materialising it cleanly into the live graph may still require ontology-aware research and supplementary operations.

## Design Principles

- Preserve user intent. The proposal's operations equal the chosen candidate's `proposedOperations`. No additions, no edits.
- Defensive supplement. If the resolution would break graph invariants (orphan refs, duplicate ids), add supplementary ops (e.g. deprecate before remove) instead of failing silently.
- Two outputs. A successful run leaves a new Proposal that links back to the Clarification, and the Clarification stays `answered`. Applying the Proposal in Studio transitions the Clarification to `applied`.

## Initialization

1. Read `$BRAID_SHARED_REFERENCE/run-environment.md` and take the workspace, the source roles, and the readers from it.
2. Parse `$ARGUMENTS`:
3. Fetch the current graph snapshot via `braid-core` once and cache it locally; subsequent sanity checks compare candidate ops against this snapshot without refetching per op.
   - A specific clarification id: process that one.
   - `all` or empty: use the `braid-core` clarification-list capability with `status: 'answered'`. Each call returns one page with a `total`, so raise `offset` by the items returned and call again until `offset` plus the items returned reaches `total`. Collect every page before processing any clarification. Step 4 moves a clarification out of `answered`, so paging while processing would shift the later pages and skip items.

## Procedure

Repeat the four steps below per clarification selected by Initialization.

### Step 1: Load the Clarification

Use the `braid-core` clarification-fetch capability for the clarification id. Read `status`, `selectedCandidateId`, `resolution`, and `candidates[]`.

Skip rules:

- `status != answered`: skip (`pending` means awaiting reviewer; `applied` / `skipped` are done).
- `resolution` is null and `selectedCandidateId` is set: fall back to that candidate's `proposedOperations` from `candidates[]`.
- Neither `resolution` nor a selected candidate: skip with reason "clarification carries no operations".

### Step 2: Sanity-Check Operations

For each operation in `resolution` (or the fallback `proposedOperations`):

1. Are referenced nodes / edges present in the current graph (for remove / update ops)?
2. Will adding new nodes / edges create duplicates?
3. Would removal orphan an inbound reference elsewhere?

Resolve issues:

- Minor (needs a deprecation step before remove, an attribute update before status flip): add supplementary ops to the resolution.
- Major (a remove cascades catastrophically; the resolution contradicts other answered clarifications): emit a new Clarification via the `braid-core` clarification-create capability; set `externalReferences` so reviewers can link back to the original clarification. Do not force-apply.

A "minor" supplementary op is one that preserves the reviewer's intent (their answer still resolves the question after the supplement runs); a "major" issue is one where applying the resolution would silently break invariants the reviewer couldn't have foreseen.

### Step 3: Submit the Proposal

Write the Proposal as a draft and submit it, as `proposal-format.md` § Writing in Pieces describes:

- Open the draft with the `rationale` `"Materialised from Clarification <id>, candidate <candidateId>."` and the `clarificationId`.
- Put the resolution's changes, then any Step-2 supplementary ones in a separate put. A candidate's bulk operation goes in as its singular changes, one per node or edge. A draft names every addition by its id, so give one the candidate left without an id a fresh one. That names the addition, and changes nothing the reviewer chose.
- Submit, and on 201 proceed to Step 4.

When a put returns an error in its `issues[]`, or is refused outright:

- If the issues come from the reviewer's chosen changes violating a current-graph invariant they couldn't have foreseen, discard the draft and emit a new Clarification per Step 2's "Major" path rather than forcing them in. One such case is a remove that targets a node something added after their answer now references.
- If the issues come from supplementary changes you added in Step 2, drop those. If the draft still can't hold the resolution, discard it and escalate as a new Clarification.

### Step 4: Close a No-Impact Clarification

A Clarification that produced a Proposal stays `answered`. Applying that Proposal in Studio is what transitions the Clarification to `applied`, so do not close it here.

Only when the chosen candidate had no graph impact (Step 3 was skipped, so no Proposal exists) do you close the Clarification directly. Use the `braid-core` clarification-apply capability with `status: 'applied'`, and omit both the proposal id and the user. The server reads who you are from the credential this run carries, so naming a user yourself would be a guess where it already knows. The server holds the state machine, never write to the `artifacts/clarifications/` directory directly.

Outcomes:

- 200: done for this Clarification.
- 409 (concurrent transition): reload the Clarification. If it is already `applied`, treat the run as successful. Otherwise re-attempt once.

## Output

`$BRAID_OUTPUT_FORM` says which contract this run answers under.

| Form | Read |
|---|---|
| `blocks` | `$BRAID_SHARED_REFERENCE/block-protocol.md`, plus `calls/` for each call you use |
| anything else | `$BRAID_SHARED_REFERENCE/prose-protocol.md`, and render nothing |

What this skill owes on top of that contract:

- The proposal is the change. The blocks are the working behind it.
- You are carrying out a decision somebody already made, so the working is narrow by design: which answer you were given, and what follows from it. Render less than a pass that went looking for something.
- One set of blocks per clarification processed. A run handling four of them is four short pieces of working, not one merged account.
- Leave `audiences` empty throughout. A proposal against the graph is read by whoever holds the gate.
- Close with § Run Summary.

| When | Call | Carries |
|---|---|---|
| Before proposing anything | `show_trace` | The clarification you read, the chosen candidate, and the nodes you checked it against. Skip it where nothing was answered and the run has only skips to report. |
| For each clarification you materialise | `show_answer` | What the chosen answer means in the ubiquitous language, and why these operations follow from it rather than the ones the candidate sketched. Name the clarification id and the nodes as `@node:<id>`. |
| When the operations land on nodes already in the graph | `show_subgraph` | The existing nodes they attach to, so a reviewer sees where a settled question put them. |

### Why This Is Worth Rendering At All

A candidate's `proposedOperations` are left empty when the question is raised, so the operations in your proposal were worked out here, against the graph as it stands now rather than as it stood when somebody asked. A reviewer applying them is trusting a derivation they never saw.

That derivation is short, which is the point. One block saying what the answer meant and one showing where it lands is usually the whole of it. Rendering more is padding, and rendering none leaves a reviewer approving operations whose only justification is that a question was once answered.

### Run Summary

Your last message, one line per clarification processed plus a count:

```
ct-2026-05-12-abc: proposal p-2026-05-12-def created (3 ops), awaiting reviewer apply
ct-2026-05-12-xyz: SKIP (status: pending, awaiting reviewer)
ct-2026-05-12-hard: escalated as new clarification ct-2026-05-12-zzz (resolution breaks edge constraints)

Processed N clarifications: M proposals produced, K new clarifications raised, L skipped.
```

Where `$BRAID_OUTPUT_FORM` is not `blocks`, this is the summary `prose-protocol.md` refers to.

## Completion Checklist

- [ ] Every `answered` Clarification has an outcome (Proposal submitted, new Clarification raised, or skipped with reason).
- [ ] Each produced Proposal's `rationale` cites the source Clarification id + candidate id.
- [ ] Each no-impact Clarification was closed to `applied` in Step 4. Each Clarification with a Proposal was left `answered` for the reviewer to apply.
- [ ] The run summary lists each clarification's outcome.

## Companion Docs

| File | When to Read | Why |
|---|---|---|
| `$BRAID_SHARED_REFERENCE/run-environment.md` | Initialization | What the framework injected, and the rule that the injected lists are the whole vocabulary. |
| `$BRAID_SHARED_REFERENCE/prose-protocol.md` | When `$BRAID_OUTPUT_FORM` is not `blocks` | What to write when this run renders nothing, and how much of it. |
| `$BRAID_SHARED_REFERENCE/block-protocol.md` | Before the first render call | The rules across every call, the provenance rule, and what a rendering run owes. |
| `$BRAID_SHARED_REFERENCE/calls/<call>.md` | Before your first use of that call | What that one call carries and the mistakes it invites. Read only the ones you were given. |
| `$BRAID_ONTOLOGY_REFERENCE/concept.md` | Before Step 2 | DDD wiring rules, needed when sanity-checking the reviewer's chosen ops against current invariants. |
| `$BRAID_SHARED_REFERENCE/proposal-format.md` | Before Step 3 | Writing a proposal as a draft in pieces, evidence ordering, what the server checks. |
| `$BRAID_SHARED_REFERENCE/content-conventions.md` | If you author a new Clarification in Step 2 | Question / candidate-description / rationale conventions. |
| `$BRAID_WRITING_STYLE` | Whenever writing a `description` | The sections each type's description holds, in order, and the punctuation the server checks. Rendered for this workspace, so it carries the workspace's own settings. |
| `$BRAID_SHARED_REFERENCE/validator-rules.md` | Before Step 3 | The four server-side validators. Self-check supplementary changes here so a put isn't refused unnecessarily. |
| `$BRAID_SHARED_REFERENCE/reference-syntax.md` | Whenever prose names a node | Token grammar for node references, and which fields accept them. |

## Notes

- If a candidate's resolution is empty (the reviewer picked an option with no graph impact), skip Step 3 and call clarification-apply without a proposal id. The server records the clarification as applied even when nothing was materialised.
- If `$BRAID_WORKSPACE/skill-extensions/ddd-clarify/EXTEND.md` exists, follow its rules after the steps above. Workspace-specific supplementary-op rules go there.
