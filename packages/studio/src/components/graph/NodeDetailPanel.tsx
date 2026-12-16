import type { GraphEdge, GraphNode, NodeId } from '@braidhq/schema'
import { ArrowDownToDot, ArrowUpFromDot, FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DetailPanel, SectionTitle } from '@/components/DetailPanel'
import { ReferenceText } from '@/components/references/ReferenceText'
import { Markdown } from '@/components/SkillTranscript/Markdown'
import { StatusBadge } from '@/components/StatusBadge'
import { unacknowledgedDrifts } from './drift'
import { NodeTypeBadge } from './NodeTypeBadge'
import { usePaletteContext } from './usePalette'

interface NodeDetailPanelProps {
  node: GraphNode
  nodesById: ReadonlyMap<NodeId, GraphNode>
  incoming: readonly GraphEdge[]
  outgoing: readonly GraphEdge[]
  onClose: () => void
  onSelectNode: (nodeId: NodeId) => void
}

// An edge type set as a mark on a relation row, in small caps as `NodeTypeBadge` and the table set a type.
const EDGE_MARK = 'shrink-0 text-2xs font-semibold [font-variant-caps:all-small-caps] text-muted-foreground'

/**
 * Shared right-side detail panel for the Map drawer, the Table, and a node reference.
 *
 * Lives in-flow as a flex sibling, not a modal Sheet, so its height matches the surrounding page chrome,
 * and stays consistent with the table's in-flow aside.
 */
export function NodeDetailPanel({
  node,
  nodesById,
  incoming,
  outgoing,
  onClose,
  onSelectNode,
}: NodeDetailPanelProps) {
  const { t } = useTranslation()
  const sources = node.metadata.sourceReferences ?? []
  return (
    <DetailPanel
      title={node.name}
      subtitle={node.id}
      onClose={onClose}
      badges={(
        <>
          <NodeTypeBadge type={node.type} />
          <StatusBadge status={node.status} label={t(`graph.status.${node.status}`)} />
        </>
      )}
    >
      {node.description && (
        // The description opens on its own paragraph under the node's name, so it takes no label of its own.
        // A rule closes it, so the panel's own sections never read as part of its last heading.
        <section className="border-b border-border pb-5">
          <div className="text-xs text-foreground">
            <Markdown text={node.description} />
          </div>
        </section>
      )}

      <FlagsSection node={node} />

      <DriftSection node={node} />

      <EdgeList
        title={t('graph.detail.incoming', { count: incoming.length })}
        icon={ArrowDownToDot}
        direction="in"
        edges={incoming}
        getOther={edge => edge.fromNodeId}
        nodesById={nodesById}
        onSelectNode={onSelectNode}
      />

      <EdgeList
        title={t('graph.detail.outgoing', { count: outgoing.length })}
        icon={ArrowUpFromDot}
        direction="out"
        edges={outgoing}
        getOther={edge => edge.toNodeId}
        nodesById={nodesById}
        onSelectNode={onSelectNode}
      />

      <section>
        <SectionTitle>{t('graph.detail.sources')}</SectionTitle>
        {sources.length === 0
          ? <p className="mt-1 text-xs text-muted-foreground">{t('graph.detail.noSources')}</p>
          : (
              <ul className="mt-1 space-y-1.5">
                {sources.map((reference, index) => (
                  <li key={`${reference.sourceId}-${index}`} className="rounded-md border border-border p-2">
                    <div className="flex items-center gap-1.5 text-xs">
                      <FileText className="size-3.5 text-muted-foreground" />
                      <span className="font-mono text-foreground">{reference.sourceId}</span>
                    </div>
                    <p className="mt-0.5 font-mono text-2xs text-muted-foreground [overflow-wrap:anywhere]">
                      {formatLocation(reference.location.uri, reference.location.startLine, reference.location.endLine)}
                    </p>
                    {reference.snippet && (
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-sm bg-muted/40 p-1.5 text-xs text-foreground/80">
                        {reference.snippet}
                      </pre>
                    )}
                  </li>
                ))}
              </ul>
            )}
      </section>
    </DetailPanel>
  )
}

function EdgeList({ title, icon: Icon, direction, edges, getOther, nodesById, onSelectNode }: {
  title: string
  icon: typeof ArrowDownToDot
  /** Which end this node is, so each row reads as a sentence in the relation's own direction. */
  direction: 'in' | 'out'
  edges: readonly GraphEdge[]
  getOther: (edge: GraphEdge) => NodeId
  nodesById: ReadonlyMap<NodeId, GraphNode>
  onSelectNode: (nodeId: NodeId) => void
}) {
  const palette = usePaletteContext()
  if (edges.length === 0)
    return null
  return (
    <section>
      <SectionTitle>{title}</SectionTitle>
      <ul className="mt-1.5 space-y-0.5">
        {edges.map((edge) => {
          const otherId = getOther(edge)
          const other = nodesById.get(otherId)
          return (
            <li key={edge.id}>
              <button
                type="button"
                onClick={() => onSelectNode(otherId)}
                title={other?.name ?? otherId}
                className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                {/* The relation is a mark on the row, so its label is set in small caps as the table sets it.
                    Read as a sentence in the relation's direction: an incoming row names the other node first,
                    so "X depends on" means X depends on this node, and an outgoing row names the relation first. */}
                {direction === 'out' && <span className={EDGE_MARK}>{palette.edgeLabel(edge.type)}</span>}
                {other && <i aria-hidden className="h-[5px] w-3 shrink-0 rounded-full" style={{ background: palette.nodeColor(other.type) }} />}
                <span className="line-clamp-2 min-w-0 font-medium text-foreground">{other?.name ?? otherId}</span>
                {direction === 'in' && <span className={EDGE_MARK}>{palette.edgeLabel(edge.type)}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * Where this node and its evidence disagree.
 *
 * Named rather than counted, because the whole content of a drift is the two claims, and where each was read.
 * A count says a node is in trouble and gives a reader nowhere to go.
 *
 * Read-only.
 * Settling one means adding its description to the acknowledged drifts,
 * which is a graph write and belongs behind the same gate as any other.
 */
function DriftSection({ node }: { node: GraphNode }) {
  const { t } = useTranslation()
  const drifts = unacknowledgedDrifts(node)
  if (drifts.length === 0)
    return null
  return (
    <section>
      <SectionTitle>{t('graph.detail.drifts', { count: drifts.length })}</SectionTitle>
      <ul className="mt-1.5 space-y-1.5">
        {drifts.map(drift => (
          <li key={drift.id} className="rounded-md border border-signal-border bg-signal-muted p-2.5">
            <div className="flex items-center gap-1.5">
              {/* The map's drift mark, so a reader arriving from a badge recognises what they opened. */}
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal ring-1 ring-signal-border" />
              <StatusBadge status={drift.severity} label={t(`graph.severity.${drift.severity}`)} />
            </div>
            <p className="mt-1 text-xs leading-relaxed text-foreground"><ReferenceText text={drift.description} /></p>
            <ul className="mt-1.5 space-y-0.5">
              {drift.sourceReferences.map((reference, index) => (
                <li key={`${reference.sourceId}-${index}`} className="font-mono text-2xs">
                  <span className="block text-foreground">{reference.sourceId}</span>
                  <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                    {formatLocation(reference.location.uri, reference.location.startLine, reference.location.endLine)}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}

function FlagsSection({ node }: { node: GraphNode }) {
  const { t } = useTranslation()
  const palette = usePaletteContext()
  const flags: string[] = []
  // Named by the ontology's label for the role, since the role id is a code the reader never chose.
  for (const role of node.metadata.missingRoles ?? [])
    flags.push(t('graph.detail.missingRole', { role: palette.sourceRoleLabel(role) }))
  if (flags.length === 0)
    return null
  return (
    <section>
      <SectionTitle>{t('graph.detail.flags')}</SectionTitle>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {/* A missing role waits on a person to supply it, so it wears the attention family. */}
        {flags.map(flag => (
          <li key={flag} className="inline-flex items-center rounded-sm border border-attention-border bg-attention-muted px-1.5 py-0.5 text-2xs font-medium text-attention-ink">
            {flag}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A source location as `uri:start-end`, the form every drift reference is listed in. */
export function formatLocation(uri: string, startLine?: number, endLine?: number): string {
  if (startLine === undefined)
    return uri
  if (endLine === undefined || endLine === startLine)
    return `${uri}:${startLine}`
  return `${uri}:${startLine}-${endLine}`
}
