import type { EmittedBlock } from '@braidhq/schema'
import type { BlockTurn } from '@/lib/blocks/collectBlocks'
import type { RunActivity as Activity } from '@/lib/blocks/runActivity'
import { CornerDownRight, MessageCircleQuestion, UserRoundX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/EmptyState'
import { ReferenceText } from '@/components/references/ReferenceText'
import { Button } from '@/components/ui/button'
import { type AnswerView, TRANSCRIPT_VIEW } from '@/lib/blocks/audience'
import { useRememberedScroll } from '@/lib/rememberedScroll'
import { cn } from '@/lib/utils'
import { renderBlock } from './renderBlock'
import { RunActivity } from './RunActivity'

/** An answer holding nothing for the reader chosen, and the readings that do hold something. */
export interface UnwrittenReading {
  /** The chosen reader, as the ontology labels them. */
  audience: string
  alternatives: readonly { id: AnswerView, label: string }[]
  onSwitch: (view: AnswerView) => void
}

export function blockAnchorId(id: string): string {
  return `block-anchor-${id}`
}

/** Brings one block into view and moves focus with it, so the next Tab continues from the block the reader chose. */
export function scrollToBlock(id: string): void {
  const target = document.getElementById(blockAnchorId(id))
  if (!target)
    return
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  target.focus({ preventScroll: true })
}

/**
 * Where a block sits, decided by what kind of block it is.
 *
 * A block carries no layout of its own, so this is the one place that turns an ordered sequence into a page.
 * A trail belongs above what it produced, and everything else reads in order at the width of the column.
 * Findings stay in the flow rather than in a rail, because two sides plus their evidence is wide content,
 * which a narrow column turns into a wall of wrapped lines.
 */
type Slot = 'strip' | 'body'

function slotFor(block: EmittedBlock['block']): Slot {
  return block.call === 'showTrace' ? 'strip' : 'body'
}

/**
 * Body blocks, with anything sharing a group gathered into one run.
 *
 * The skill says which blocks are readings of the same thing, and this decides what that looks like.
 * Grouping is preserved in arrival order, so a group appears where its first member did rather than jumping up.
 */
function groupRuns(blocks: readonly EmittedBlock[]): Array<{ key: string, group: string | null, blocks: EmittedBlock[] }> {
  const runs: Array<{ key: string, group: string | null, blocks: EmittedBlock[] }> = []
  for (const entry of blocks) {
    const group = entry.block.group ?? null
    const open = group === null ? undefined : runs.find(run => run.group === group)
    if (open)
      open.blocks.push(entry)
    else
      runs.push({ key: entry.id, group, blocks: [entry] })
  }
  return runs
}

/**
 * A block written for the reader who is here, rather than for everyone.
 *
 * Most of an answer is addressed to whoever asked,
 * and the few blocks naming an audience are the whole reason for the toggle.
 * Left looking like the rest, they read as more of the same, and switching reader appears to change nothing.
 */
function forThisReader(block: EmittedBlock['block']): boolean {
  return block.audiences.length > 0
}

function Anchored({ entry }: { entry: EmittedBlock }) {
  return (
    <div
      id={blockAnchorId(entry.id)}
      tabIndex={-1}
      className={cn(
        'scroll-mt-6 outline-none',
        // A plate like a finding's, since both are an aside on the answer rather than a peer of it.
        // The ink rule across its top, the one the page header carries, marks it as written for this reader.
        forThisReader(entry.block) && 'rounded-md border border-border bg-card px-4 py-3 shadow-[inset_0_3px_0_var(--rule)]',
      )}
    >
      {renderBlock(entry.block)}
    </div>
  )
}

export function BlockCanvas({ turns, running, activity, unwritten, scrollKey = null }: {
  turns: readonly BlockTurn[]
  running: boolean
  activity: Activity
  /**
   * Set when the answer exists but holds nothing for the reader chosen,
   * so the canvas names that reader rather than claiming no question was asked.
   */
  unwritten?: UnwrittenReading | undefined
  /** Names the conversation shown, so the column returns to where it was left after the reader visits another surface. */
  scrollKey?: string | null
}) {
  const { t } = useTranslation()
  const scrollRef = useRememberedScroll(scrollKey)
  // A section keeps the place of the turn it came from,
  // so a first turn that rendered nothing does not hand that place away.
  const populated = turns
    .map((turn, index) => ({ turn, followUp: index > 0 }))
    .filter(entry => entry.turn.blocks.length > 0)
  const total = populated.reduce((count, entry) => count + entry.turn.blocks.length, 0)

  if (total === 0 && !running && unwritten) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto">
        <EmptyState
          icon={UserRoundX}
          title={t('blocks.canvas.unwrittenTitle', { audience: unwritten.audience })}
          description={t('blocks.canvas.unwrittenDescription')}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {unwritten.alternatives.map(alternative => (
                <Button key={alternative.id} size="sm" variant="outline" onClick={() => unwritten.onSwitch(alternative.id)}>
                  {t('blocks.canvas.readAs', { audience: alternative.label })}
                </Button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => unwritten.onSwitch(TRANSCRIPT_VIEW)}>
                {t('blocks.canvas.readTranscript')}
              </Button>
            </div>
          )}
        />
      </div>
    )
  }

  if (total === 0 && !running) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto">
        <EmptyState
          icon={MessageCircleQuestion}
          title={t('blocks.canvas.emptyTitle')}
          description={t('blocks.canvas.emptyDescription')}
        />
      </div>
    )
  }

  return (
    // A size container, so paired blocks sit side by side by the answer column's own width,
    // which the outline and the reference peek narrow without the window changing.
    <div ref={scrollRef} className="@container min-w-0 flex-1 overflow-y-auto scrollbar-thin px-4 py-5 sm:px-6">
      <div className="flex flex-col gap-7">
        {running && <RunActivity activity={activity} />}
        {populated.map(({ turn, followUp }) => (
          <section key={turn.key} className="flex flex-col gap-4">
            {turn.question && followUp && (
              <div className="flex flex-col gap-1.5 border-t border-border pt-6">
                <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <CornerDownRight className="size-3.5" />
                  {t('blocks.canvas.followUp')}
                </span>
                <p className="text-xs text-foreground"><ReferenceText text={turn.question} /></p>
              </div>
            )}
            {turn.blocks.filter(entry => slotFor(entry.block) === 'strip').map(entry => (
              <Anchored key={entry.id} entry={entry} />
            ))}
            {groupRuns(turn.blocks.filter(entry => slotFor(entry.block) === 'body')).map(run => (
              run.blocks.length > 1
                ? (
                    // Side by side where the page allows it, and stacked where it does not.
                    // The comparison is the skill's claim, while the arrangement is this surface's decision.
                    <div key={run.key} className="grid grid-cols-1 gap-4 @3xl:grid-cols-2 [&>*]:min-w-0">
                      {run.blocks.map(entry => <Anchored key={entry.id} entry={entry} />)}
                    </div>
                  )
                : <Anchored key={run.key} entry={run.blocks[0]!} />
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
