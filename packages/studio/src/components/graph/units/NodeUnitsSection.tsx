import type { NodeId } from '@braidhq/schema'
import { Waypoints } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DetailRow, SectionTitle } from '@/components/DetailPanel'
import { useUnitNetwork } from '@/lib/queries'
import { unitNeighbours } from './unitMap'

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
  const neighbours = unitNeighbours(network?.relations ?? [])
  return (
    <section>
      <SectionTitle>{t('graph.detail.units', { count: citing.length })}</SectionTitle>
      <ul className="mt-1.5 space-y-0.5">
        {citing.map(unit => (
          <li key={unit.key}>
            <DetailRow
              icon={Waypoints}
              label={unit.name}
              after={t('graph.detail.relatedUnits', { count: neighbours.get(unit.key)?.size ?? 0 })}
              title={unit.path}
              onClick={() => onOpenUnit(unit.key)}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
