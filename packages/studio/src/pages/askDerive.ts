import type { GraphEdge, GraphNode, NodeId, NodeTypeDescriptor, SessionGroup } from '@braidhq/schema'
import { NODE_REFERENCE_KIND, scanReferences } from '@braidhq/schema'
import { indexRegions, readHierarchy } from '@/components/graph/map/regions'

/** What a past conversation is listed under, the reader's own title before the question that opened it. */
export function answerTitle(group: SessionGroup): string {
  return group.title ?? group.firstPrompt
}

/** Conversations listed under one title, the latest first. */
export interface TitleRun {
  readonly key: string
  readonly latest: SessionGroup
  /** The rest under the same title, newest first, which the list folds behind a count. */
  readonly older: readonly SessionGroup[]
}

function titleKey(group: SessionGroup): string {
  return answerTitle(group).trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

/**
 * Folds conversations that share a title into one entry.
 *
 * The same question asked again lists as the same line, so a reader scanning for one sees it once.
 * Expects the newest first, as the conversations arrive, and keeps each title where its latest conversation sits.
 */
export function collapseDuplicateTitles(groups: readonly SessionGroup[]): TitleRun[] {
  const runs: Array<{ key: string, latest: SessionGroup, older: SessionGroup[] }> = []
  const byKey = new Map<string, { older: SessionGroup[] }>()
  for (const group of groups) {
    const key = titleKey(group)
    const open = byKey.get(key)
    if (open) {
      open.older.push(group)
      continue
    }
    const run = { key: group.groupId, latest: group, older: [] as SessionGroup[] }
    byKey.set(key, run)
    runs.push(run)
  }
  return runs
}

/** One region of the domain a reader can start a question from. */
export interface StartingRegion {
  readonly id: NodeId
  readonly name: string
  /** Nodes the region holds, itself included, the same weight the map sizes its card by. */
  readonly size: number
}

/**
 * The largest regions of the domain, indexed the way the map indexes them.
 *
 * The ontology's container type draws the regions,
 * so a workspace whose ontology declares none offers no starting points.
 */
export function largestRegions(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  nodeTypes: readonly NodeTypeDescriptor[],
  limit: number,
): StartingRegion[] {
  const hierarchy = readHierarchy(nodeTypes)
  if (!hierarchy.containerType)
    return []
  const index = indexRegions(nodes, edges, hierarchy)
  const nameOf = new Map(nodes.map(node => [node.id, node.name]))
  return index.regions
    .map(id => ({ id, name: nameOf.get(id) ?? id, size: index.members.get(id)?.length ?? 0 }))
    // Stable, so regions of equal weight keep the snapshot's order rather than shuffling between visits.
    .sort((a, b) => b.size - a.size)
    .slice(0, limit)
}

/** The ids of the nodes a question names, read as whole tokens, so `ctx.order` is never taken for part of `ctx.orderLine`. */
export function nodesNamedIn(question: string): ReadonlySet<string> {
  return new Set(scanReferences(question).filter(match => match.reference.kind === NODE_REFERENCE_KIND).map(match => match.reference.id))
}

/** The question with every whole token naming `nodeId` taken out, and the space it leaves closed up. */
export function withoutNode(question: string, nodeId: string): string {
  let result = ''
  let at = 0
  for (const match of scanReferences(question)) {
    if (match.reference.kind !== NODE_REFERENCE_KIND || match.reference.id !== nodeId)
      continue
    result += question.slice(at, match.start)
    at = match.end
  }
  result += question.slice(at)
  return result.replace(/\s{2,}/g, ' ').trimStart()
}
