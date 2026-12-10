import type { EmittedBlock, RenderBlock } from '@braidhq/schema'
import { useTranslation } from 'react-i18next'
import { decodeEntities } from '@/lib/entities'
import { cn } from '@/lib/utils'
import { blockAnchorId, scrollToBlock } from './BlockCanvas'

/** The translation key naming a block kind, for a block without a title and for the transcript's audit line. */
export function blockKindKey(call: RenderBlock['call']):
  | 'blocks.outline.showAnswer'
  | 'blocks.outline.showEvidence'
  | 'blocks.outline.showFinding'
  | 'blocks.outline.showMatrix'
  | 'blocks.outline.showTrace'
  | 'blocks.outline.showDiagram'
  | 'blocks.outline.showSubgraph'
  | 'blocks.outline.showSection'
  | 'blocks.outline.showCheck'
  | 'blocks.outline.showCustom' {
  switch (call) {
    case 'showAnswer':
      return 'blocks.outline.showAnswer'
    case 'showEvidence':
      return 'blocks.outline.showEvidence'
    case 'showFinding':
      return 'blocks.outline.showFinding'
    case 'showMatrix':
      return 'blocks.outline.showMatrix'
    case 'showTrace':
      return 'blocks.outline.showTrace'
    case 'showDiagram':
      return 'blocks.outline.showDiagram'
    case 'showSubgraph':
      return 'blocks.outline.showSubgraph'
    case 'showSection':
      return 'blocks.outline.showSection'
    case 'showCheck':
      return 'blocks.outline.showCheck'
    case 'showCustom':
      return 'blocks.outline.showCustom'
    default: {
      const exhaustive: never = call
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`)
    }
  }
}

/**
 * Two things are worth spotting from the index alone.
 * Where the sources disagree, and which part of the answer was written for this reader.
 * The rest is shared, and an index giving every line the same weight, cannot say which line is the one they came for.
 */
function isConflict(block: RenderBlock): boolean {
  return block.call === 'showFinding' && block.verdict === 'conflict'
}

function toneFor(block: RenderBlock): string {
  if (isConflict(block))
    return 'font-semibold text-foreground'
  if (block.audiences.length > 0)
    return 'font-medium text-foreground'
  return 'text-muted-foreground'
}

/**
 * The answer's shape at a glance, one line per block, because an index is for finding your place rather than for reading.
 * The counts a reader weighs the answer by live in the page header instead, which every width keeps.
 */
export function BlockOutline({ blocks }: {
  blocks: readonly EmittedBlock[]
}) {
  const { t } = useTranslation()
  if (blocks.length === 0)
    return null

  return (
    <aside className="hidden w-56 shrink-0 flex-col gap-4 overflow-y-auto scrollbar-thin border-l border-border px-3 py-4 xl:flex">
      <div>
        <h2 className="mb-2 text-xs font-medium text-muted-foreground">
          {t('blocks.outline.title')}
        </h2>
        <ul className="space-y-0.5">
          {blocks.map(({ id, block }) => (
            <li key={id}>
              <a
                href={`#${blockAnchorId(id)}`}
                onClick={(event) => {
                  event.preventDefault()
                  scrollToBlock(id)
                }}
                className={cn(
                  'block truncate rounded-sm px-1.5 py-1 text-xs transition-colors duration-150',
                  'hover:bg-accent hover:text-foreground',
                  toneFor(block),
                  isConflict(block) && 'flex items-center gap-1.5',
                )}
              >
                {/* The same mark a conflict wears on the map, so the index needs no second legend. */}
                {isConflict(block) && <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal ring-1 ring-signal-border" />}
                <span className="truncate">{block.title === undefined ? t(blockKindKey(block.call)) : decodeEntities(block.title)}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
