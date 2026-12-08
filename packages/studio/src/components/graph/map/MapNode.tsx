import type { Placed } from './layout'
import { cn } from '@/lib/utils'
import { wrapText } from './layout'
import { measureText, SANS } from './measure'

export const NODE_W = 180
// A type mark row and two title lines.
export const NODE_H = 54
/** Space between a title or type label and the drift badge beside it. */
export const BADGE_GAP = 8
const NODE_FONT = `600 13px ${SANS}`

// The type label's size in `.map-node .type-label`, and how wide a small cap runs against a capital at that size, as measured in Overpass.
const TYPE_LABEL_PX = 10
const SMALL_CAP_SCALE = 0.72
/** The type mark's bar, the size the map legend draws it. */
const MARK_W = 12
const MARK_GAP = 3

export function MapNode({ x, y, colors, kind, typeLabel, title, fullTitle, drift, selected, cited, dim, added = false, change, onActivate }: {
  x: number
  y: number
  colors: readonly string[]
  kind: 'node' | 'stack' | 'ghost'
  typeLabel: string
  title: string
  fullTitle: string
  drift: number
  selected: boolean
  cited: boolean
  dim: boolean
  /** A node a pending proposal would add, drawn on a dashed rule until it is applied. */
  added?: boolean
  /**
   * What a compared or proposed change did to this node, for a slice drawn as a diff.
   * Added is the same dashed success rule as `added`, updated takes an info rule, and removed a dashed danger one.
   */
  change?: 'added' | 'updated' | 'removed'
  onActivate: () => void
}) {
  const lines = wrapText(title, NODE_W - 20, 2, NODE_FONT, measureText)
  // The type label shares its row with the drift badge, so it stops short of it.
  const labelRoom = NODE_W - 22 - Math.max(1, colors.length) * (MARK_W + MARK_GAP) - (drift > 0 ? driftBadgeWidth(drift, 10) + BADGE_GAP : 0)
  // Set in small caps as `NodeTypeBadge` sets it, so it is measured as capitals at the small caps' height.
  const label = wrapText(typeLabel, labelRoom, 1, `600 ${TYPE_LABEL_PX * SMALL_CAP_SCALE}px ${SANS}`, (text, font) => measureText(text.toLocaleUpperCase(), font))[0] ?? ''
  const main = colors[0] ?? 'var(--muted-foreground)'
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`${typeLabel}: ${fullTitle}`}
      aria-pressed={kind === 'node' ? selected : undefined}
      className={cn('map-node', kind, selected && 'selected', cited && 'cited', dim && 'dim', (added || change === 'added') && 'added', change === 'updated' && 'updated', change === 'removed' && 'removed')}
      transform={`translate(${x},${y})`}
      style={{ '--type': main } as React.CSSProperties}
      onClick={(event) => {
        event.stopPropagation()
        onActivate()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onActivate()
        }
      }}
    >
      {fullTitle !== title || lines.join(' ') !== title ? <title>{fullTitle}</title> : null}
      {(selected || cited) && <rect className="halo" x={-5} y={-5} width={NODE_W + 10} height={NODE_H + 10} rx={7} />}
      <rect className="b" width={NODE_W} height={NODE_H} rx={4} />
      <rect className="focus-ring" data-export-skip x={-4} y={-4} width={NODE_W + 8} height={NODE_H + 8} rx={7} />
      {/* The type mark as the legend and NodeTypeBadge set it: a short bar in the type's colour, then its label.
          A stack holding several types shows one bar for each. */}
      {colors.map((color, i) => (
        <rect key={`${color}-${i}`} x={10 + i * (MARK_W + MARK_GAP)} y={10} width={MARK_W} height={5} rx={2.5} fill={color} />
      ))}
      <text className="type-label" x={10 + Math.max(1, colors.length) * (MARK_W + MARK_GAP) + 2} y={15}>{label}</text>
      {lines.map((line, i) => <text key={i} className="title" x={10} y={32 + i * 15}>{line}</text>)}
      {drift > 0 && <DriftBadge right={NODE_W - 6} centerY={11.5} count={drift} size={10} />}
    </g>
  )
}

/** Badge text size for a card title size, a step below it so the badge never outweighs the name. */
export function badgeSize(titleSize: number): number {
  return Math.round(titleSize * 0.72 * 2) / 2
}

export function driftBadgeWidth(count: number, size: number): number {
  return Math.ceil(measureText(String(count), `600 ${size}px ${SANS}`) + size * 0.5 + 15)
}

/**
 * A drift count on signal yellow, inside the card's top row and right-aligned to its padding.
 * A rounded pill with a dot rather than a warning triangle, because drift is recorded doubt, not an alarm.
 */
export function DriftBadge({ right, centerY, count, size }: { right: number, centerY: number, count: number, size: number }) {
  const w = driftBadgeWidth(count, size)
  const h = Math.round(size + 5)
  const dot = size * 0.25
  return (
    <g className="map-drift" transform={`translate(${right - w},${centerY - h / 2})`}>
      <rect width={w} height={h} rx={h / 2} />
      <circle cx={6 + dot} cy={h / 2} r={dot} />
      <text x={6 + dot * 2 + 3.5} y={h / 2} dominantBaseline="central" style={{ fontSize: size }}>{count}</text>
    </g>
  )
}

/** The point a fraction of the way along a route, measured by length. Halfway lands a label in the gap between two ranks. */
export function alongRoute(points: readonly Placed[], fraction: number): Placed {
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y))
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * fraction
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!
    if (remaining <= length && length > 0) {
      const a = points[i]!
      const b = points[i + 1]!
      const f = remaining / length
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }
    }
    remaining -= length
  }
  return points[points.length - 1] ?? { x: 0, y: 0 }
}

/** A smooth path through dagre's route points, so edges bend rather than kink. */
export function curve(points: readonly Placed[]): string {
  if (points.length < 3)
    return `M${points.map(p => `${p.x},${p.y}`).join('L')}`
  let d = `M${points[0]!.x},${points[0]!.y}`
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!
    const next = points[i + 1]!
    const mx = (p.x + next.x) / 2
    const my = (p.y + next.y) / 2
    d += ` Q${p.x},${p.y} ${i === points.length - 2 ? `${next.x},${next.y}` : `${mx},${my}`}`
  }
  return d
}
