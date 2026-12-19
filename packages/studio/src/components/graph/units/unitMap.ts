import type { NodeId, NodeTypeId, UnitNetworkUnit, UnitRelation, UnitRelationKind } from '@braidhq/schema'
import type { Bounds, Placed, RouteRequest, WeightedLink } from '../map/layout'
import type { OverviewCardShape } from '../map/OverviewCard'
import type { UnitGraph } from '@/lib/queries'
import { backboneLinks, boundsOf, layoutOverview, neighbourMap, weightTiers } from '../map/layout'

/** A unit drawn on the overview as the map draws a region, sized by how many other units it relates to. */
export interface UnitCard extends OverviewCardShape {
  /** Distinct units it relates to, through any kind of relation. */
  readonly related: number
  readonly uncited: boolean
}

export interface UnitOverview {
  readonly cards: readonly UnitCard[]
  readonly positions: ReadonlyMap<string, Placed>
  readonly bounds: Bounds
}

/**
 * Lays every unit out as an overview card, as the map lays out its regions.
 *
 * Placed from every relation, never from the kinds on show,
 * so hiding a kind takes its lines away without moving a single card.
 */
export function unitOverview(network: UnitGraph, options: {
  typeOf: (id: NodeId) => NodeTypeId | undefined
  sortTypes: (types: readonly NodeTypeId[]) => readonly NodeTypeId[]
  /** Sizes a card's title at its tier, as the map sizes a region's. */
  measureCard: (title: string, tier: 0 | 1 | 2, drift: number) => Pick<OverviewCardShape, 'lines' | 'w' | 'h'>
}): UnitOverview {
  const names = displayNames(network.units)
  const neighbours = unitNeighbours(network.relations)
  const tierOf = weightTiers(network.units.map(unit => neighbours.get(unit.key)?.size ?? 0))
  const cards = network.units.map((unit): UnitCard => {
    const related = neighbours.get(unit.key)?.size ?? 0
    const tier = tierOf(related)
    return {
      id: unit.key,
      name: unit.name,
      tier,
      ...options.measureCard(names.get(unit.key) ?? unit.name, tier, 0),
      composition: compositionOf(unit, options),
      drift: 0,
      related,
      uncited: unit.nodeIds.length === 0,
    }
  })
  const links = pairLinks(network.relations, new Set())
  const positions = layoutOverview(cards, links, backboneLinks(links))
  const bounds = boundsOf(cards.map(card => ({ ...positions.get(card.id)!, w: card.w, h: card.h })), 20)
  return { cards, positions, bounds }
}

/** Each unit with the units it relates to, through any kind of relation. */
export function unitNeighbours(relations: readonly UnitRelation[]): Map<string, Set<string>> {
  return neighbourMap(relations.map(relation => ({ a: relation.from, b: relation.to })))
}

/**
 * One line per pair of units,
 * a shared group counted twice since two units in one group stay related however they word it.
 */
export function pairLinks(relations: readonly UnitRelation[], hidden: ReadonlySet<UnitRelationKind>): WeightedLink[] {
  const byPair = new Map<string, { a: string, b: string, weight: number }>()
  for (const relation of relations) {
    if (hidden.has(relation.kind))
      continue
    const [a, b] = relation.from < relation.to ? [relation.from, relation.to] : [relation.to, relation.from]
    const key = `${a}\u0000${b}`
    const link = byPair.get(key) ?? { a, b, weight: 0 }
    link.weight += relation.kind === 'sharedGroup' ? 2 * relation.weight : relation.weight
    byPair.set(key, link)
  }
  return [...byPair.values()]
}

/** A unit's relations grouped by the unit at their other end, in the order each other unit first appears. */
export function relationsByOther(relations: readonly UnitRelation[], self: string): Map<string, UnitRelation[]> {
  const byOther = new Map<string, UnitRelation[]>()
  for (const relation of relations) {
    if (relation.from !== self && relation.to !== self)
      continue
    const other = relation.from === self ? relation.to : relation.from
    byOther.set(other, [...(byOther.get(other) ?? []), relation])
  }
  return byOther
}

/** The focused unit's line to one related unit or one stack of them, carrying every relation it stands for. */
export interface FocusEdge extends RouteRequest {
  readonly relations: readonly UnitRelation[]
  /** Whether a change travels toward `to`, toward `from` as well, or neither way. */
  readonly arrow: 'none' | 'forward' | 'both'
  /** What the line rests on, in the reader's words. */
  readonly reason: string
}

/** Related units folded into one card, since they relate to the focus the same way and for the same reason. */
export interface FocusStack {
  readonly id: string
  readonly keys: readonly string[]
}

export interface UnitFocus {
  /** The focused unit first, then each related unit drawn on its own. */
  readonly members: readonly string[]
  readonly stacks: readonly FocusStack[]
  readonly edges: readonly FocusEdge[]
}

/**
 * The focused unit and every unit related to it, with one line to each.
 *
 * One line per pair, since a layout routing two lines between the same cards, one each way, cannot place them.
 * A directed relation sets the line's direction, so what the focus has to re-check lies to its left and what it sends on to its right.
 * A pair related only by what they share runs out of the focus, beside the ones it reaches.
 *
 * Past `budget` lines, units that relate the same way for the same reason fold into a stack, the largest first,
 * as the map folds a region too large to draw, until the count fits or nothing more folds.
 */
export function unitFocus(relations: readonly UnitRelation[], focus: string, options: {
  hidden: ReadonlySet<UnitRelationKind>
  reason: (relations: readonly UnitRelation[]) => string
  budget: number
  expanded: ReadonlySet<string>
}): UnitFocus {
  const byOther = relationsByOther(relations.filter(relation => !options.hidden.has(relation.kind)), focus)
  const single = [...byOther].map(([other, between]): FocusEdge => {
    const inward = between.some(relation => relation.directed && relation.to === focus)
    const outward = between.some(relation => relation.directed && relation.from === focus)
    const [from, to] = inward && !outward ? [other, focus] : [focus, other]
    return { id: other, from, to, relations: between, arrow: inward && outward ? 'both' : inward || outward ? 'forward' : 'none', reason: options.reason(between) }
  })

  const groups = new Map<string, FocusEdge[]>()
  for (const edge of single) {
    const signature = `${edge.from === focus ? 'out' : 'in'}|${edge.arrow}|${edge.reason}`
    groups.set(signature, [...(groups.get(signature) ?? []), edge])
  }
  const foldable = [...groups].filter(([signature, edges]) => edges.length > 1 && !options.expanded.has(signature)).sort((a, b) => b[1].length - a[1].length)
  const folded = new Map<string, FocusEdge[]>()
  let count = single.length
  for (const [signature, edges] of foldable) {
    if (count <= options.budget)
      break
    folded.set(signature, edges)
    count -= edges.length - 1
  }

  const foldedIds = new Set([...folded.values()].flat().map(edge => edge.id))
  const stacks = [...folded].map(([signature, edges]): FocusStack => ({ id: signature, keys: edges.map(edge => edge.id) }))
  const edges = [
    ...single.filter(edge => !foldedIds.has(edge.id)),
    ...[...folded].map(([signature, members]): FocusEdge => {
      const first = members[0]!
      const outward = first.from === focus
      return { id: signature, from: outward ? focus : signature, to: outward ? signature : focus, relations: members.flatMap(edge => edge.relations), arrow: first.arrow, reason: first.reason }
    }),
  ]
  return { members: [focus, ...single.filter(edge => !foldedIds.has(edge.id)).map(edge => edge.id)], stacks, edges }
}

/**
 * Unit names with the text most of them share at either end left off,
 * such as a document-code prefix or a shared kind word at the end, so a card shows what tells one unit from the next.
 * Only text shared by at least half the names and cut at a separator,
 * since one stray name should not decide for the rest.
 */
export function displayNames(units: readonly Pick<UnitNetworkUnit, 'key' | 'name'>[]): Map<string, string> {
  const names = units.map(unit => unit.name)
  const prefix = sharedEnd(names, name => name)
  const suffix = sharedEnd(names, name => [...name].reverse().join(''))
  return new Map(units.map((unit) => {
    let name = unit.name
    if (prefix && name.startsWith(prefix))
      name = name.slice(prefix.length)
    if (suffix && name.endsWith(suffix))
      name = name.slice(0, name.length - suffix.length)
    name = name.trim()
    return [unit.key, name || unit.name]
  }))
}

/** The longest run at one end that at least half the names share, ending on a separator, read through `view`. */
function sharedEnd(names: readonly string[], view: (name: string) => string): string {
  if (names.length < 2)
    return ''
  const counts = new Map<string, number>()
  for (const name of names.map(view)) {
    for (let index = 2; index < name.length; index++) {
      if (/[\s_\-/:.]/.test(name[index - 1]!))
        counts.set(name.slice(0, index), (counts.get(name.slice(0, index)) ?? 0) + 1)
    }
  }
  let best = ''
  for (const [end, count] of counts) {
    // At least two names, so with only two a name's own words are never taken for shared ones.
    if (count >= Math.max(2, names.length / 2) && end.length > best.length)
      best = end
  }
  return view(best)
}

/** The node types a unit cites, in the ontology's order, with how many of each. */
export function compositionOf(unit: UnitNetworkUnit, options: { typeOf: (id: NodeId) => NodeTypeId | undefined, sortTypes: (types: readonly NodeTypeId[]) => readonly NodeTypeId[] }): Array<{ type: NodeTypeId, count: number }> {
  const counts = new Map<NodeTypeId, number>()
  for (const id of unit.nodeIds) {
    const type = options.typeOf(id)
    if (type)
      counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  return options.sortTypes([...counts.keys()]).map(type => ({ type, count: counts.get(type)! }))
}
