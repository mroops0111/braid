import type { NodeTypeId } from '@braidhq/schema'
import { cn } from '@/lib/utils'
import { usePaletteContext } from './usePalette'

/** A node type's colour as the legend draws it, a short rounded bar. */
export function TypeMark({ color, className }: { color: string, className?: string }) {
  return <i aria-hidden className={cn('h-[5px] w-3 shrink-0 rounded-full', className)} style={{ background: color }} />
}

/**
 * A node type, named the way the map's legend names it: a short bar in the type's colour, then the label in ink.
 * The colour comes from the workspace's ontology, or a stable hash of the id when the ontology gives none.
 * The label stays ink rather than tinted, so a pale type colour never costs it contrast.
 */
export function NodeTypeBadge({ type, className }: { type: NodeTypeId, className?: string }) {
  const palette = usePaletteContext()
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-2xs font-semibold [font-variant-caps:all-small-caps] text-foreground', className)}>
      <TypeMark color={palette.nodeColor(type)} />
      {palette.nodeLabel(type)}
    </span>
  )
}
