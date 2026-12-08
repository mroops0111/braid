import type { ShowSubgraph } from '@braidhq/schema'
import { useTranslation } from 'react-i18next'
import { emphasizeAddedFor, useSubgraphDataSource } from '@/components/graph/GraphDataSource'
import { SubgraphMap } from '@/components/graph/map/SubgraphMap'
import { usePendingOperations, useWorkspaceScope } from '@/lib/blocks/WorkspaceScopeContext'
import { decodeEntities } from '@/lib/entities'

/**
 * The slice of the graph an answer stands on, drawn by the graph surface itself.
 *
 * The same node plates, palette, and left-to-right reading the map's region view uses, fed a source filtered to these ids.
 * Drawing it any other way would give the product two visual languages,
 * for one thing, and a reader would have to learn both.
 *
 * The block carries ids only, so names, types, and colours come from the live snapshot,
 * and stay right when a node is renamed.
 */
export function ShowSubgraphBlock({ block }: { block: ShowSubgraph }) {
  const { t } = useTranslation()
  const workspaceId = useWorkspaceScope()
  const pending = usePendingOperations()
  const source = useSubgraphDataSource(workspaceId ?? '', block.nodes, pending)
  // A run names the nodes an answer stands on, and a run that proposes names some it has only proposed.
  // Previewing the pending changes puts those on the canvas as additions, so the slice is whole.
  // Anything still missing is a citation the graph no longer accounts for,
  // which is worth saying out loud rather than quietly leaving a gap.
  const drawn = new Set(source.nodes.map(node => node.id))
  const missing = block.nodes.filter(nodeId => !drawn.has(nodeId))

  return (
    <figure className="my-1">
      <figcaption className="mb-2 text-xs font-medium text-muted-foreground">
        {block.title === undefined ? t('blocks.subgraph.title') : decodeEntities(block.title)}
      </figcaption>
      {workspaceId && !source.isEmpty && (
        // Drawn at its own size, so a slice of a dozen nodes is read whole rather than panned.
        <div className="rounded-md border border-border bg-background">
          <SubgraphMap workspaceId={workspaceId} source={source} emphasizeAdded={emphasizeAddedFor(source)} />
        </div>
      )}
      {missing.length > 0 && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t('blocks.subgraph.notInGraph', { count: missing.length })}
        </p>
      )}
    </figure>
  )
}
