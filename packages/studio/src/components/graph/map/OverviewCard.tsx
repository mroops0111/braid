import type { NodeTypeId } from '@braidhq/schema'
import type { Placed, WeightedLink } from './layout'
import { cn } from '@/lib/utils'
import { usePaletteContext } from '../usePalette'
import { CARD_TIERS, wrapText } from './layout'
import { BADGE_GAP, badgeSize, DriftBadge, driftBadgeWidth } from './MapNode'
import { measureText, SANS } from './measure'

/** What an overview card shows, whether it stands for a region of the graph or for a unit. */
export interface OverviewCardShape {
  readonly id: string
  readonly name: string
  readonly lines: readonly string[]
  readonly tier: 0 | 1 | 2
  readonly w: number
  readonly h: number
  /** The node types beneath it and how many of each, in the ontology's order, for the bar along its foot. */
  readonly composition: ReadonlyArray<{ type: NodeTypeId, count: number }>
  readonly drift: number
}

/**
 * A card's title lines and size at its tier.
 * One weight at every tier, since the tier's size carries the card's weight,
 * and the title stops short of a drift badge.
 */
export function measureCard(title: string, tier: 0 | 1 | 2, drift: number): Pick<OverviewCardShape, 'lines' | 'w' | 'h'> {
  const metrics = CARD_TIERS[tier]
  const font = `600 ${metrics.fs}px ${SANS}`
  const badge = drift > 0 ? driftBadgeWidth(drift, badgeSize(metrics.fs)) + BADGE_GAP : 0
  const lines = wrapText(title, metrics.max - badge, 2, font, measureText)
  const w = Math.max(70, Math.max(...lines.map(line => measureText(line, font))) + badge + metrics.pad * 2)
  const h = lines.length * metrics.lh + metrics.pad * 1.4 + metrics.bar + 6
  return { lines, w, h }
}

/** One overview card centred on `at`, with its name, the composition bar along its foot, and any drift. */
export function OverviewCard({ card, at, tooltip, cited = false, dim = false, dashed = false, onOpen, onHover }: {
  card: OverviewCardShape
  at: Placed
  tooltip: string
  cited?: boolean
  dim?: boolean
  /** A card nothing has been read into yet, drawn on a dashed rule with its name quieted. */
  dashed?: boolean
  onOpen: () => void
  onHover: (hovering: boolean) => void
}) {
  const palette = usePaletteContext()
  const metrics = CARD_TIERS[card.tier]
  const total = card.composition.reduce((sum, part) => sum + part.count, 0)
  const barWidth = card.w - metrics.pad * 2
  let cursor = metrics.pad
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={card.name}
      className={cn('map-card', cited && 'cited', dim && 'dim')}
      transform={`translate(${at.x - card.w / 2},${at.y - card.h / 2})`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen()
        }
      }}
    >
      <title>{tooltip}</title>
      {cited && <rect className="halo" x={-5} y={-5} width={card.w + 10} height={card.h + 10} rx={7} />}
      <rect className="b" width={card.w} height={card.h} rx={4} strokeWidth={metrics.stroke} strokeDasharray={dashed ? '5 4' : undefined} />
      <rect className="focus-ring" data-export-skip x={-4} y={-4} width={card.w + 8} height={card.h + 8} rx={7} />
      {card.lines.map((line, i) => (
        <text key={i} x={metrics.pad} y={metrics.pad * 0.7 + metrics.fs + i * metrics.lh} style={{ fontSize: metrics.fs, fontWeight: 600 }} className={cn(dashed && 'fill-muted-foreground')}>{line}</text>
      ))}
      {card.composition.map((part) => {
        const w = barWidth * part.count / total
        const x = cursor
        cursor += w
        return <rect key={part.type} x={x} y={card.h - metrics.pad * 0.7 - metrics.bar} width={Math.max(0, w - 1.5)} height={metrics.bar} rx={metrics.bar / 2} fill={palette.nodeColor(part.type)} />
      })}
      {card.drift > 0 && <DriftBadge right={card.w - metrics.pad} centerY={metrics.pad * 0.7 + metrics.fs * 0.62} count={card.drift} size={badgeSize(metrics.fs)} />}
    </g>
  )
}

/**
 * The overview's lines between cards.
 * The backbone always shows, and so does every line of the hovered card.
 * With cards cited, the lines between two cited cards lead and the rest are quieted.
 */
export function OverviewLinks({ links, positions, backbone, hover, cited }: {
  links: readonly WeightedLink[]
  positions: ReadonlyMap<string, Placed>
  backbone: ReadonlySet<WeightedLink>
  hover: string | null
  cited?: ReadonlySet<string>
}) {
  const anyCited = (cited?.size ?? 0) > 0
  return (
    <g>
      {links.map((link) => {
        const a = positions.get(link.a)
        const b = positions.get(link.b)
        const touches = hover !== null && (link.a === hover || link.b === hover)
        if (!a || !b || (!backbone.has(link) && !touches))
          return null
        const both = (cited?.has(link.a) && cited.has(link.b)) ?? false
        return (
          <path
            key={`${link.a}-${link.b}`}
            className={cn('map-link', touches && 'hot', both && 'cited', ((hover && !touches) || (!hover && anyCited && !both)) && 'dim')}
            strokeWidth={both ? 6 : 1 + Math.sqrt(link.weight) * 2.2}
            d={`M${a.x},${a.y}L${b.x},${b.y}`}
          />
        )
      })}
    </g>
  )
}
