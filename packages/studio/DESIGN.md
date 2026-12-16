# Braid Studio Design

Studio is the reading and steering surface of a reviewed domain model. Every rule below serves that position. The graph is the spine, a reader should come away with an answer they trust, and recorded doubt is shown as part of the map rather than as alarm.

The visual world is **Network Map**, the look of a transit network map and its signage. Ink lines on a pale ground, a navy rail, and one signal colour that always means something.

## Colour

All colour comes from tokens in `src/styles.css`. Components never name a Tailwind palette colour such as `amber-500` or `emerald-600`.

| Role | Tokens | Used For |
| --- | --- | --- |
| Ground and ink | `--background`, `--card`, `--foreground`, `--muted-foreground`, `--border` | Pages, plates, text |
| Rule | `--rule` | Ink lines: the 3px rule under the page header, drawer edges, a panel header's lower edge |
| Rail | `--sidebar*` | The navy navigation rail only |
| Signal | `--signal`, `--signal-muted`, `--signal-border` | Drift and conflicts, cited or arrived-at nodes, and "you are here". Nothing else |
| Success | `--success*` | Applied, covered, consistent, completed |
| Info | `--info*` | Running, pending, informational |
| Attention | `--attention*` | Waiting on a person: a decision, a clarification, a source to reconnect |
| Danger | `--danger*`, `--destructive` | Failed, rejected, errors, destructive actions |
| Content | ontology `color` | Node and edge types only, supplied by the ontology at run time |
| Identity | `--remote-1` to `--remote-6`, hashed from an id | Which server a workspace belongs to, as a stripe on the rail. The set never includes yellow. A workspace itself is told apart by its letters on a white plate, not by hue |

Each status family has a mark (`--x`), a quiet ground (`-muted`), a rule (`-border`) and an ink safe for text on that ground (`-ink`). Signal and danger also have `-foreground`, the ink set on the mark itself, such as a count on a badge. `StatusBadge` maps every status to one family, so a status looks the same on every surface.

Focus rings use `--ring`, a neutral ink, never signal yellow. Selected text uses the info ground.

## Type

Type is plain and functional. Hierarchy comes from size and weight, never from letter spacing, so Chinese reads as naturally as English.

- **Sans**: Braid Sans, with Noto Sans TC for Chinese, for all interface text, names, numbers, and dates. Braid Sans is Overpass with even room above the capitals and below the baseline, so a label centres beside an icon or inside a box. Braid Mono is Overpass Mono with the same change.
- **Mono**: Braid Mono, only where the characters themselves matter, such as ids, file paths, code, and hashes.
- **Weights**: three only. Regular (400) for body text, medium (500) for labels, buttons, and section titles, semibold (600) for page and pane titles.
- **Sizes**: four steps cover the app.
  - `text-2xs` for meta only, such as a time, a count, or an id under a title.
  - `text-xs` is the interface default, for labels, controls, table rows, and pane prose.
  - `text-sm` for reading prose, page titles, and a list row's title, which is what a reader scans a queue by. A table's rows, such as Build's board, keep `text-xs`.
  - `text-base` for a detail pane's title.
- **Section titles** are `text-xs font-medium text-muted-foreground`, in sentence case like all English copy (see Style under Copy). Interface text is never uppercased or letter-spaced, because both break Chinese into spaced-out characters.
- **The one exception** is the type label on a map plate and on `NodeTypeBadge`. It is an ontology label set as signage, in small caps.
- **Contrast**: body text 4.5:1 or better, marks and large text 3:1. No opacity modifiers on `text-muted-foreground` for content a person needs to read.

## Icons

Icons come from lucide only, at two sizes. Use `size-4` beside body text and in buttons, and `size-3.5` in dense rows and meta lines. Status dots are `size-2`. No emoji in the interface.

## Shape

Shapes stay plain so the ink rules and the signal colour carry the meaning.

- **Plates**: content groups are `rounded-md border` plates. A plate written for one reader carries an ink rule across its top (`shadow-[inset_0_3px_0_var(--rule)]`). A drift or conflict plate takes the signal ground.
- **No Side Stripes**: no coloured `border-l` accents on cards, rows, or callouts. A selected list row is a plate boxed in a thin ink rule (`ListRow`), a selected map node gains a heavier ink border and a halo, and the sidebar's current surface is a reversed plate.
- **Type Marks**: a node type is a short bar in its colour followed by its label in ink (`NodeTypeBadge`), the same as the map legend. A mark on a thing, a badge or a map plate, sets the label in small caps. A control that lists types, the legend or a filter, sets it as the ontology wrote it. An edge type is a mark too, in small caps in a table cell or a drawer's relation row, but a label drawn along an edge on the map is inline and stays as written.
- **Inline Node Tags**: a node named in prose (`ReferenceTag`) is ink text on a 14% tint of its type's colour, the ground its card takes on the map. No strip and no box, so a paragraph dense with names still reads as a paragraph.
- **Status, Type, and Count**: a state a record is in (pending, applied, failed) is a `StatusBadge`. What kind of thing it is, a node type, is the type bar. A number is plain text. A row never shows the same fact twice.
- **Drift Mark**: a signal-yellow dot, or a rounded pill with a dot and a count on map plates. Never a warning triangle.
- **Radii** stay small (`--radius` is 0.25rem). Shadows are rare and only for overlays.

## Layout

Every surface sits in the same shell and reuses the same few panes, so a reader learns the layout once.

- **Shell**: a navy rail on the left (`w-60`, or `w-14` collapsed), a workspace header with a 3px ink rule, then at most one banner per concern (sources, reactor, batch, run) and the surface.
- **Surfaces** use `SurfaceLayout`, which holds an optional list pane, the main column, and an optional detail pane.
- **Width**: a detail pane's content runs its full width, so every block ends at the same edge. The exceptions are a document read as an article and the batch form, which sit in a centred column.
- **List Rows** are one shape on every queue (Ask, Inbox, History, Activity): the title first at body size, clamped to two lines (`ListRowTitle`), then one muted `text-2xs` line (`ListRowMeta`). That line carries what the row is about on the left, joined by middle dots, and its time alone at the right edge, so the times form one column down the list. A row shows only its own time. One that has none shows none rather than borrowing another. Lists have no group headings; a fact a heading would carry goes into each row's line. Build is the exception: its rows are a table, with fixed columns aligned across rows.
- **Record Views**: a record with a run behind it offers the same tabs Ask does, under the pane's band: the record itself first (answer, question, or change), then its basis, then the run's transcript with its event count. Nothing that explains a record is folded at the foot of it.
- **Detail panes** share one header: status badges, a `text-base` semibold title, the id in mono `text-2xs` beneath, then an ink rule (`border-rule`) above the sections. Actions on the record sit in the header (History) or in a footer bar when they settle it (Inbox). Section titles inside are `text-xs font-medium text-muted-foreground`.
- **List Toggle**: a list is put away and brought back with the panel glyph (`PanelLeftClose` / `PanelLeftOpen`) at every width, never a list or menu glyph, which belongs to the rail's drawer.
- **Map Plates**: a node inside a region is the region card at its smallest tier, so opening a region keeps the same signage: a white plate in a thin ink rule, its type label in small caps, its title in semibold ink. Its type is the type mark, a short bar in the type's colour before the small-caps label, one bar per type for a stack. Colour never fills or rules the plate, and never runs the card's width, where a single type would read as an underline; only a region card's bar spans it, because there it shows the region's make-up. A stack takes a dashed ink rule. A region opens at no less than 0.8 zoom, and pans past that.
- **Detail Sheets**: every pane that shows one node or record beside a surface is the same sheet (`SHEET_CLASS`), a card ground behind a 3px ink left rule, 384px wide and full width below `md`. Laid over a surface it casts `shadow-sheet`; a list sheet opening from the left casts `shadow-sheet-left`.
- **The map** owns its whole surface. Its drawer always lays over it, so opening it never relayouts the map.
- **Reference Peek**: a node mentioned anywhere opens in the peek beside the current surface, and the reader keeps their place. "Open in graph" is the explicit way to leave. The peek is the same sheet as the map's drawer and sits under the workspace header like it. From `xl` it docks beside a reading surface instead of laying over it.

## Responsive

Studio ships in a browser tab and in a desktop window that can be dragged narrow. Breakpoints follow Tailwind's defaults.

| Width | Behaviour |
| --- | --- |
| `xl` 1280px and up | Everything shown, including the answer outline column |
| `lg` 1024 to 1279px | Outline hidden, its counts move into the answer header. The reference peek, and the graph's filter list and detail pane, lay over the surface. Icon-only secondary buttons carry a tooltip |
| `md` 768 to 1023px | The rail collapses to icons with tooltips. A list pane becomes a side sheet behind a Show List button. Detail panes and the peek overlay the surface instead of squeezing it |
| Below `md` | The rail becomes an off-canvas drawer opened from the header. The surface comes first, with a Show List button that lays the list over it at full width, and picking a row puts the list away. Overlays take the full width. Wide tables and diagrams scroll sideways inside their own box |

At every width, text never breaks one character per line, toolbars wrap or overflow into a menu rather than crush their labels, and on a touch pointer every target is at least 36px. The small button sizes grow to 36px under `pointer-coarse` so desktop density is kept.

## Interaction

The redesign changes how Studio looks, not what its controls do.

- **Keep Flows**: a button that existed before keeps what it does and where it leads. Layout may move it, but a redesign does not change the click path unless the old path was wrong.
- **Esc** closes the innermost thing first. A menu goes before a selection, a selection before a drawer, and a drawer before a region.
- **Keyboard**: every action is reachable by Tab with a visible ring. An icon-only button carries an `aria-label`. A label whose meaning needs a sentence uses `HintText`, never a bare `title`.
- **Motion** is short and functional, and respects `prefers-reduced-motion`.

## Copy

Copy follows the same split as the product, with framework words fixed and content words taken from the ontology. It is written for someone getting a job done.

- **Plain and Direct**: say what a thing is and what the reader can do with it. Do not explain the product's philosophy, argue a design choice, or use metaphor.
- **Short**: one sentence where one will do. A hint answers one question.
- **Locales**: English and Traditional Chinese, both complete.
- **One Vocabulary**: an English UI word matches the code identifier it names. Renaming one renames the other.
- **Typographic Marks**: one ellipsis character `…` for a truncation or a busy label, never three periods. `→` is reserved for a directed relationship, such as an edge's two ends or a pointer at a target.
- **Skeleton words** come from the framework (Inbox, Proposal, Clarification, Apply, Source, Run, Node, Edge, History, Drift). **Content words** (node types, edge types, roles, audiences) come from the ontology and are shown as the ontology labels them.
- **Drift and Conflict**: drift is the disagreement recorded on a node (落差). Conflict is a verdict an answer reaches about two sources (矛盾).
- **No Raw Ids in Prose**: a status, severity, or field name is shown by its translated label, never its code, except where the id itself is the subject (mono, under a title).
- **Style**: all English UI copy is in sentence case: buttons, tabs, headings, section titles, menu items, badges, status labels, placeholders, and tooltips capitalize only the first word, such as "Search nodes" and "Expand map". Proper nouns and product names keep their capitals: Braid, Studio, the surface names on the rail (Ask, Graph, Build, Inbox, Documents, History, Activity, Settings, as in "Go to Settings"), the Reactor, MCP, OIDC, AI, GitHub, Google Drive, Slack, LINE, Discord, Notion, Tauri, Neo4j, Mermaid, Markdown, Git, macOS, PNG, SVG, JSON, ID, URL, API, SQL, Domain-Driven Design (DDD), the workspace roles Owner, Maintainer, and Guest, and ontology type names, which are shown as the ontology labels them. No em dashes in UI strings.

## Verification

Every change is checked in the running app, light and dark, at 1440, 1024, 768, and 390px wide, by a reviewer that drives the browser rather than reading the diff. A change is done when that review finds nothing material.
