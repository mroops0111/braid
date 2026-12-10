import type { CoverageCard, GraphNode, NodeId, NodeTypeId } from '@braidhq/schema'
import type { RegionIndex } from '@/components/graph/map/regions'
import { CoverageState } from '@braidhq/schema'

/**
 * The states a document is grouped under, which are the pipeline's alone.
 *
 * Drift is left out on purpose.
 * It is recorded uncertainty about what the model says, and part of the map of the domain,
 * so it is shown on the rows and the ribbon rather than as a queue a reader is asked to clear.
 */
export type PipelineState = Exclude<CoverageState, 'drifted'>

/**
 * Groups are met in the order of how directly each can be acted on,
 * never in the precedence order, which answers a different question.
 * That one settles which state a document shows when several are true.
 */
export const PIPELINE_GROUPS: readonly PipelineState[] = [
  'running',
  'awaitingDecision',
  'failed',
  'sourceChanged',
  'uncovered',
  'covered',
]

/** Every pipeline state this Studio knows, which is every coverage state but drift. */
const KNOWN_PIPELINE_STATES: ReadonlySet<string> = new Set(CoverageState.options.filter(state => state !== 'drifted'))

/**
 * Whether the server holds drift against this card.
 * A state this Studio does not know, such as `conflicted` from a server older than the Drift rename, counts as drift,
 * so the card stays on the board and out of every run-all rather than falling through both.
 */
export function isDrifted(card: CoverageCard): boolean {
  return card.state === 'drifted' || !KNOWN_PIPELINE_STATES.has(card.state)
}

/**
 * Where a document stands in the pipeline, with drift set aside.
 *
 * The schema's precedence puts drift above uncovered and covered,
 * so a card the server calls drifted has already been judged not running, not waiting,
 * not failed and not changed at source.
 * What is left is whether the model took anything in from it,
 * which the card carries as the version applied and the nodes that cite it.
 */
export function pipelineState(card: CoverageCard): PipelineState {
  if (!isDrifted(card))
    return card.state as PipelineState
  return card.incorporatedSha !== undefined || card.nodeIds.length > 0 ? 'covered' : 'uncovered'
}

/**
 * The cards a group's run-all reads again.
 *
 * A card the server calls drifted is shown in the group its pipeline state puts it in,
 * but a run-all never sweeps it in, as documents with drift were never in a runnable group before.
 * Reading it again can overwrite what someone still has to settle, so it is run one at a time from its own detail.
 */
export function runAllScope(cards: readonly CoverageCard[]): CoverageCard[] {
  return cards.filter(card => !isDrifted(card))
}

/** One region a document's nodes land in, or the nodes that land in none. */
export interface CardRegion {
  /** The region's container node, or null for nodes no region claims. */
  readonly region: NodeId | null
  readonly nodeIds: readonly NodeId[]
  /** How many of those nodes are of each type, most first. */
  readonly types: readonly { readonly type: NodeTypeId, readonly count: number }[]
}

/**
 * The regions a document feeds, the one it feeds most first.
 *
 * Nodes missing from the snapshot are dropped, since there is nothing on the map to open for them.
 * Nodes no region claims, such as one shared across several, are gathered last under a null region.
 */
export function regionsOf(
  nodeIds: readonly NodeId[],
  index: RegionIndex,
  byId: ReadonlyMap<NodeId, GraphNode>,
): CardRegion[] {
  const buckets = new Map<NodeId | null, NodeId[]>()
  for (const id of nodeIds) {
    if (!byId.has(id))
      continue
    const region = index.regionOf.get(id) ?? null
    const bucket = buckets.get(region)
    if (bucket)
      bucket.push(id)
    else
      buckets.set(region, [id])
  }
  const out: CardRegion[] = []
  for (const [region, ids] of buckets) {
    const counts = new Map<NodeTypeId, number>()
    for (const id of ids) {
      const type = byId.get(id)!.type
      counts.set(type, (counts.get(type) ?? 0) + 1)
    }
    const types = [...counts.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
    out.push({ region, nodeIds: ids, types })
  }
  return out.sort((a, b) => {
    if ((a.region === null) !== (b.region === null))
      return a.region === null ? 1 : -1
    return b.nodeIds.length - a.nodeIds.length
  })
}

/**
 * The region most of a document's nodes land in, or null when none of them land in one.
 * A tie goes to the region the snapshot lists first, so the board does not reshuffle between renders.
 */
export function homeRegion(
  nodeIds: readonly NodeId[],
  index: RegionIndex,
  byId: ReadonlyMap<NodeId, GraphNode>,
): NodeId | null {
  const placed = regionsOf(nodeIds, index, byId).filter(entry => entry.region !== null)
  if (placed.length === 0)
    return null
  const order = new Map(index.regions.map((id, position) => [id, position]))
  const top = placed[0]!.nodeIds.length
  return placed
    .filter(entry => entry.nodeIds.length === top)
    .sort((a, b) => (order.get(a.region!) ?? 0) - (order.get(b.region!) ?? 0))[0]!
    .region
}
