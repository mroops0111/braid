# Content Conventions

How to write the human-facing string fields a skill produces. These rules apply across every ontology; ontology-specific aspects (what to address in a given node type's description, etc.) live in the active ontology's `concept.md`.

Hard caps (min / max lengths, single-line regex) live in the MCP tool `inputSchema` each capability exposes; the agent sees them at call time and the server rejects violations. This document is the **soft recipe** schema can't express: target lengths, tone, structure, language policy, and rules like "first paragraph is prose" that need prose to describe.

## Precedence

Four layers shape a string field, and a higher one always wins where two disagree.

1. **Server Hard Caps**: the lengths and formats the tool schema enforces.
2. **Ontology Semantics**: the topics the active ontology's `concept.md` assigns each node type, and its vocabulary rules.
3. **Workspace Style**: what the workspace declares in `$BRAID_WRITING_STYLE`, described in § Workspace Writing Style.
4. **Shipped Defaults**: the rest of this document.

A workspace style narrows the defaults. It never removes a topic the ontology asks for, and it never relaxes two render rules, plain text in `node.name` and a prose first paragraph in `node.description`.

## Common Rules (All Fields)

- **Plain text** is the default for every field **except `node.description`**, which allows markdown. Plain-text fields render verbatim; markdown leaks as raw `**` / `#` characters there.
- **No code identifiers in prose** (file paths, line numbers, type ids). Those go in `metadata.sourceReferences`, or in a `show_evidence` block where the surface draws them as locations a reader can open, never in the human-facing string itself. **Graph node ids are the one exception**, and only in the token form `@node:<id>`, which Studio renders as a live tag. See `reference-syntax.md` for the grammar and for which fields accept it.
- **No newlines** unless the field's spec explicitly allows multiple paragraphs (currently only `node.description`).
- **No leading / trailing whitespace.**

## Language Policy

When the workspace declares a `language` in `$BRAID_WRITING_STYLE`, every name and description is written in that language, whatever language its source used. Translate the source rather than quoting it. `zh-Hant` is Traditional Chinese and `zh-Hans` Simplified, and the two never mix. Never store a second copy in another language, since Studio translates for a reader when it shows the text. The server flags a line in the wrong language or the wrong script.

Without a declared language, every string field follows the language of the **source it was extracted from**, whatever document, spec, or code comment grounded the node. If that source is written in Chinese, names and descriptions are in Chinese first. Per-node language then follows per-node source.

## Per-Field Rules

### `node.name`

- **Format**: human-facing display string. Distinct from `id`, which is an opaque identifier (e.g. `id = create-order`, `name = Create Order` or `建立訂單`).
- **Length**: aim for ≤ 60 including any bilingual suffix.
- **Style**: match a code identifier when one clearly maps to the node, otherwise use a descriptive title or a noun phrase. Per-type naming specifics (which types mirror a code identifier, which read as a title) are the active ontology's opinion; its `concept.md` spells them out.
- **Bilingual Suffix (Optional)**: skip it when the workspace declares a language. Otherwise, when the workspace is multilingual, the name follows its source's language and may carry the alternate language in parentheses (half-width `()` or full-width `（）` both accepted):
  - Source in English, readers expect 中文: `Create Order (建立訂單)`
  - Source in 中文, readers expect English: `建立訂單 (Create Order)`
  - Skip the suffix when the name is already an identifier the reader will recognise either way.

### `node.description`

- **Format**: **markdown allowed**. Multiple short paragraphs encouraged. Inline `code`, bold for emphasis, lists, tables, and fenced code (including ```` ```mermaid ```` diagrams) are all fine. Headings (`#`, `##`) are discouraged since the field already lives under a section header in the UI.
- **First paragraph is always prose**. The very first block must be a plain paragraph (no heading, no list, no blockquote, no fenced code). The Graph view card uses the first paragraph as its preview; non-prose openings render badly in the 200px card. Subsequent blocks can be any markdown.
- **Prefer structure over run-on prose** when the content has structure:
  - **Enumerations** (preconditions, side effects, allowed values, related nodes): use a bullet list or table. Don't pack 5 items into a comma-separated sentence.
  - **State transitions** (e.g. the chain `draft`, `submitted`, `approved`, `archived`): use a mermaid `stateDiagram-v2` or a 3-column table (`from | event | to`).
  - **Flows / orchestration** (event-driven sagas, multi-step processes): use a mermaid `sequenceDiagram` or `flowchart`.
  - **Comparisons** (this concept vs that concept): use a 2-column table.
  - Prose only when the point genuinely flows as one thought.
- **Length**: aim for the **shortest text that lets a reader without the source understand this node**. Typically 2-5 short paragraphs (or a list / table / diagram plus a sentence) for non-trivial nodes; a single line is fine for terminal commands / events.
- **Content goal**: convey *causality*, not just identity. A reader should be able to answer "what is this, why does it exist, what does it interact with, what would break if I remove it" from the description alone. The type's `NodeTypeDescriptor.description` already names the *kind*; this field describes the *instance*.
- **Per-type aspects**: each ontology's `concept.md` lists the *topics* to cover per type (a type's purpose, its boundaries, how it connects). Treat the list as **topics to address**, not a template; pick the topics the source actually grounds; don't invent.
- **Card Template**: when `$BRAID_WRITING_STYLE` declares a template for the node's type, follow it. The description opens with an unlabelled prose paragraph, then each section in the template's order, each opened by its title in bold on its own line, such as `**Why It Exists**`. Every `required` section must appear, and the server flags one that is missing. Skip an optional section the source doesn't ground. The ontology's topics still go somewhere in the card.
- **Default Skeleton**: a type without a template follows this order, skipping any part the source doesn't ground. A trivial event might be one line, and a strategically critical aggregate might use all four.
  1. **What It Is**: one paragraph identifying the node in domain terms.
  2. **Why It Exists**: the business reason, not "the spec says so".
  3. **How It Connects**: what triggers it, what it triggers, and which neighbours matter. Use a bullet list, table, or mermaid diagram for multi-item or flow content.
  4. **Caveats**: failure modes, edge cases, and things the source explicitly excluded.
- **Don't repeat the type**. Don't open with "This is a bounded context that…"; open with the subject.
- **No newline-padding tricks**. Two newlines for paragraph break, one for line break inside a list item. Don't add blank lines just to inflate the description.

### `edge.metadata.sourceReferences[].location.anchor`

- **Format**: short slug or section heading, plain text.
- **Length**: ≤ 80 chars typical.

### `proposal.rationale`

- **Format**: one paragraph plain text.
- **Length**: aim for 1-5 sentences, ≤ 500 chars.
- **Structure**: three beats in this order:
  1. **What** changed (1 clause, e.g. "Added one subsystem with 3 operations and 2 events").
  2. **Why** (the trigger: name the sources it was derived from, e.g. "from the checkout spec and its handler directory").
  3. **Scope hint** (anything noteworthy about what was deliberately *excluded*, e.g. "reactions deferred to a follow-up pass").

### `clarify.question`

- **Format**: a single question sentence ending with `?`.
- **Length**: aim for ≤ 200.
- **Audience**: the reviewer pool the **active ontology** serves, not the skill author. The ontology's own `concept.md` names that pool explicitly and shows what the right vocabulary looks like for that ontology; consult it before writing.
- **Translate, don't transliterate**: same principle as `node.description`. The question reads in the active ontology's ubiquitous language. Do not paste the ontology's own graph vocabulary (its node and edge type ids, the names of its structural relationships) or any code-side identifier (file path, class name, route, framework concept) into the question; the active ontology's `concept.md` enumerates which terms its reviewers will and will not recognise, and shows the parenthetical convention when a code-side name is genuinely the clearest cross-team reference. Lower graph topology, exact node ids, and the engineering reasoning into the ticket's `context` field instead, which has no audience constraint and is the right place for skill-author notes.
- **Style**: name both candidate readings in the question itself, in the ontology's vocabulary, so a reviewer can grok the alternatives from the question alone.

### `clarify candidate.description`

- **Format**: one-line plain text.
- **Length**: aim for ≤ 100.
- **Audience**: same as `clarify.question`. The reviewer is picking between domain outcomes, not GraphOperations.
- **Translate, don't transliterate**: same principle as `clarify.question`. The candidate describes the outcome the reviewer will pick in the active ontology's vocabulary, not the operations behind it.
- **Style**: imperative or declarative, fitting the answer.

### `DriftIssue.description`

Already specified by `drift-detection.md` (pattern: `{source A} {says X}, {source B} {does Y}. {one-line consequence}.`). Plain text, no markdown. Cite both sources concretely.

## Workspace Writing Style

`$BRAID_WRITING_STYLE` is a JSON object holding the workspace's own style, and it is unset when the workspace declares none. Read it at the start of any run that writes a name or a description.

- **`language`**: the one language to write in, as § Language Policy describes.
- **`guide`**: an absolute path to the workspace's prose style guide. Read it before writing, and follow it wherever it doesn't contradict a higher layer in § Precedence.
- **`templates`**: a card template per node type, as § `node.description` describes.
- **`checks`**: the level of each style check the server runs, `off`, `warning`, or `error`. An `error` check returns a `400` like any validation error, so fix it the same way. `validator-rules.md` § StyleValidator lists the checks.
- **`externalCheck`**: a checker command to run over your drafts before you submit them, described below.

### External Check

A workspace may name its own checker, such as a prose linter. Braid ships none and depends on none, so this step exists only when `externalCheck` is present.

1. Write each name and description you are about to submit into a fresh directory, one Markdown file per node named after its id.
2. Run `externalCheck.command` with that directory appended as the last argument.
3. A non-zero exit with findings means a draft needs work. Fix each finding by the checker's own criteria, rewrite the file, and run it again, at most 3 rounds.
4. If the command itself fails to run, such as a missing binary, note that in your run summary and submit anyway. The checker advises, while the server's validators decide.
