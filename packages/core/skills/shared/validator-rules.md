# Validator Rules

The server runs four validators on every write to a proposal draft, on submit, and on Apply. A draft write keeps what they find with the draft and returns it on the changes it touched. Only a write that would break the graph's shape, including `draft.edge-to-removed-node` for an edge change the draft's own node removal would undo, or that breaks a rule of the call itself, is refused. Submit and Apply return `400` with a `code: BRAID-VALIDATION` body and an `issues[]` array naming each violation when any issue has `severity: 'error'`. `warning` issues don't block either, and appear on the proposal review pane.

Reading this doc lets a skill self-check its changes before putting them, avoiding round-trips on issues the LLM can spot locally.

Validator source: `packages/core/src/infrastructure/validation/`.

## 1. OntologyTypeValidator

**What it checks.** Every `node.type` is in the active ontology's `nodeTypes[].id` set; every `edge.type` is in `edgeTypes[].id`. Case-sensitive.

**Codes emitted.**

| Code | When |
|---|---|
| `ontology.unknown-node-type` | A node carries a type not in the ontology |
| `ontology.unknown-edge-type` | An edge carries a type not in the ontology |

**How to self-check.** Fetch the ontology via `braid-core` once during Initialization; every emitted node/edge `type` must equal an `id` literally. Tempted to write `Context` or `CONTAINS`? Re-read the response. Type ids are lowercase camelCase like `boundedContext` and `contains`.

## 2. StructuralValidator

**What it checks.** For every edge in the proposal-applied snapshot:

- The edge's source node type is listed in `edgeTypes[<type>].fromTypes`.
- The edge's target node type is listed in `edgeTypes[<type>].toTypes`.
- The cardinality (`1:1` / `1:N` / `N:1` / `N:N`) is respected across the whole graph.

Reads cardinality "one-to-many" left-to-right: `1:N` means each target accepts at most one source, sources fan out without limit.

**Codes emitted.**

| Code | When |
|---|---|
| `structural.endpoint-type-from` | Edge source's node type isn't allowed by `edgeTypes[<type>].fromTypes` |
| `structural.endpoint-type-to` | Edge target's node type isn't allowed by `edgeTypes[<type>].toTypes` |
| `structural.cardinality-source` | A single source node exceeds the per-edge-type source-side cap |
| `structural.cardinality-target` | A single target node exceeds the per-edge-type target-side cap |

**How to self-check.** For every `addEdge` op you generate, walk to the source and target node (in the operations buffer + the model-snapshot baseline), look up the node's type, and assert membership in `fromTypes` / `toTypes`. For cardinality, count edges of each type that touch each node. Refuse to emit an op that pushes either side over the declared limit.

## 3. EvidenceValidator

**What it checks.** Every node carries an evidence trail:

- At least one `metadata.sourceReferences[]` entry, **OR**
- a non-empty `metadata.missingRoles[]`, the declared source roles whose evidence is missing.

Also: a node with `status: 'completed'` must have at least one `sourceReferences` entry (completion is a claim of fact and requires a citation).

And: every `DriftIssue` attached to a node's `metadata.driftIssues[]` is surfaced as a `ValidationIssue` preserving its severity. An `error`-severity DriftIssue blocks Apply unless the human has added its `description` string to `metadata.acknowledgedDrifts[]` (humans write that field; skills do not).

**Codes emitted.**

| Code | When |
|---|---|
| `evidence.no-source-or-missing-roles` | Node has no sources AND no `missingRoles` |
| `evidence.completed-no-source` | Node is `status: completed` but `sourceReferences[]` is empty |
| `evidence.drift` | A DriftIssue on the node's metadata (severity passed through; `error` blocks apply) |

**How to self-check.** Treat `metadata` as required on every node you emit. If a node has no source yet, list the declared roles whose evidence is missing in `metadata.missingRoles`. Never emit empty `metadata`.

## 4. OrphanEdgeValidator

**What it checks.** Every edge's `fromNodeId` and `toNodeId` resolve to a node in the snapshot.

**Codes emitted.**

| Code | When |
|---|---|
| `edge.dangling-source` | Edge points at a `fromNodeId` that doesn't exist |
| `edge.dangling-target` | Edge points at a `toNodeId` that doesn't exist |

**How to self-check.** When emitting `addEdge`, the endpoints must either already exist in the model snapshot or be added by the draft, in an earlier put or the same one. Removing a node (`removeNode`) without first removing edges that touch it leaves orphans. Prefer `updateNode { status: 'deprecated' }` instead.

## Reading the Issues

A refusal from submit or Apply carries the issues in a problem body like this one.

```json
{
  "type": "about:blank",
  "title": "ValidationError",
  "status": 400,
  "code": "BRAID-VALIDATION",
  "issues": [
    {
      "code": "structural.endpoint-type-from",
      "severity": "error",
      "message": "Edge ... has source node of type ...",
      "edgeId": "edge.checkout-cmd-cancel"
    }
  ]
}
```

A draft write returns issues in the same shape, in its body's `issues[]`. Most carry a `nodeId` or `edgeId` pinning the offending artifact, while `structural.preview-failed` names it only in its message. Fix the cited changes and put only those again, never the whole draft. When the same issue survives **3 corrections**, discard the draft, list the issue in your run summary, and stop.

## Writing Style

Every description and name a proposal writes is also checked against the workspace's writing style, which `$BRAID_WRITING_STYLE` lays out. Its findings come back as `warning` or `info` issues with a `style.` code, so they never cause a `400` and never block Apply. Before storing a proposal, the server applies the style's mechanical fixes itself, such as CJK spacing and Title Case, so what reaches the review pane is only what needs a rewrite.

## What's Not Enforced Server-Side

A few rules the SKILL.md files mention (e.g. "no Context Mapping edge auto-emitted") are skill-level conventions, not server validators. They live in the SKILL.md Completion Checklist; the server happily accepts violations.
