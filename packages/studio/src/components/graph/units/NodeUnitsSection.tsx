import type { NodeId } from '@braidhq/schema'
import { Waypoints } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SectionTitle } from '@/components/DetailPanel'
import { useUnitNetwork } from '@/lib/queries'

/**
 * The units whose evidence lies behind one node, each opening the Units view on itself.
 *
 * The way back from the graph to the documents, so a reader who found a node can ask what else the same document touches.
 * Hidden when no unit cites the node, as for one read only from code.
 */
export function NodeUnitsSection({ workspaceId, nodeId, onOpenUnit }: {
  workspaceId: string
  nodeId: NodeId
  onOpenUnit: (key: string) => void
}) {
  const { t } = useTranslation()
  const { data: network } = useUnitNetwork(workspaceId)
  const citing = (network?.units ?? []).filter(unit => unit.nodeIds.includes(nodeId))
  if (citing.length === 0)
    return null
  const relatedCount = (key: string): number =>
    new Set((network?.relations ?? []).flatMap(relation => (relation.from === key ? [relation.to] : relation.to === key ? [relation.from] : []))).size
  return (
    <section>
      <SectionTitle>{t('graph.detail.units', { count: citing.length })}</SectionTitle>
      <ul className="mt-1.5 space-y-0.5">
        {citing.map(unit => (
          <li key={unit.key}>
            <button
              type="button"
              onClick={() => onOpenUnit(unit.key)}
              title={unit.path}
              className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
            >
              <Waypoints className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="line-clamp-2 min-w-0 flex-1 font-medium text-foreground">{unit.name}</span>
              <span className="shrink-0 text-2xs text-muted-foreground">{t('graph.detail.relatedUnits', { count: relatedCount(unit.key) })}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
