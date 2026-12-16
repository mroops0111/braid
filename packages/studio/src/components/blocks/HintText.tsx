import type { ReactNode } from 'react'
import { useRef, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/**
 * A short label whose meaning needs a sentence, reachable by keyboard focus as well as hover.
 * A bare `title` reaches neither a keyboard nor a screen reader,
 * and these labels are the only place the reading is explained.
 *
 * A tap reaches it too.
 * A touch screen has no hover, and Radix closes a tooltip on press,
 * so a click pins the hint open until the next click on the label, a press elsewhere, or Esc.
 */
export function HintText({ hint, className, children }: { hint: string, className?: string, children: ReactNode }) {
  const [open, setOpen] = useState(false)
  // A ref rather than state, because Esc and an outside press unpin and close in the same event,
  // and the close that follows must already see the hint unpinned.
  const pinned = useRef(false)
  const trigger = useRef<HTMLSpanElement | null>(null)

  const unpin = (): void => {
    pinned.current = false
    setOpen(false)
  }

  return (
    <Tooltip
      open={open}
      onOpenChange={(next) => {
        // Pointer leave and blur would close a pinned hint, and only the reader's own dismissal should.
        if (!next && pinned.current)
          return
        setOpen(next)
      }}
    >
      <TooltipTrigger asChild>
        <span
          ref={trigger}
          tabIndex={0}
          className={cn('cursor-help rounded-xs underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
          // Preventing default skips Radix's own press handling, which would close the hint as it opens.
          onPointerDown={event => event.preventDefault()}
          onClick={(event) => {
            event.preventDefault()
            if (pinned.current) {
              unpin()
              return
            }
            pinned.current = true
            setOpen(true)
          }}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent
        className="max-w-64"
        onEscapeKeyDown={unpin}
        onPointerDownOutside={(event) => {
          // The label is outside the hint, and pressing it is the toggle's to handle.
          if (event.target instanceof Node && trigger.current?.contains(event.target)) {
            event.preventDefault()
            return
          }
          unpin()
        }}
      >
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}
