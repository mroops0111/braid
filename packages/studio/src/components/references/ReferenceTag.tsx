import type { NodeId, Reference } from '@braidhq/schema'
import type { CSSProperties } from 'react'
import type { ResolvedReference } from '@/lib/references/ReferenceResolver'
import { NODE_REFERENCE_KIND } from '@braidhq/schema'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useReferenceRegistry } from '@/lib/references/ReferenceRegistryContext'
import { cn } from '@/lib/utils'
import { ReferenceLabel } from './ReferenceLabel'
import { usePeekTarget, useReferencePeek } from './ReferencePeek'

interface ReferenceTagProps {
  reference: Reference
  className?: string
}

// Inline and cloned across a line break, so a long name wraps with the sentence rather than as a centred block.
const BASE_TOKEN_CLASS = 'inline rounded-sm px-1 py-px text-left transition-colors [box-decoration-break:clone]'

/**
 * An id nobody could resolve is an address, so it is set as one.
 * A resolved reference shows the name instead, in the surrounding type,
 * because a reader meeting `ctx.remoteSigningTask` mid-sentence, has been handed the machinery rather than the thing.
 * The id stays a hover away, where somebody who wants to paste it can still reach it.
 */
const UNRESOLVED_TOKEN_CLASS = 'font-mono'

/**
 * Renders one reference as a highlighted token with a hover card.
 * Kind-agnostic by design, everything it shows comes from the registry, so a new kind needs no change here.
 */
export function ReferenceTag({ reference, className }: ReferenceTagProps) {
  const { t } = useTranslation()
  const registry = useReferenceRegistry()
  const peek = useReferencePeek()
  // Acting leaves the pointer on the trigger, which would reopen the card,
  // so reopening is suppressed until the pointer actually leaves.
  const [cardOpen, setCardOpen] = useState(false)
  const suppressCardRef = useRef(false)
  const resolved = registry?.resolve(reference) ?? null
  // While a peek is open it already shows the node in full, and below `xl` it lies over the page,
  // where a card left open would sit on top of the very node it is showing.
  const peekOverlaid = usePeekTarget() !== null

  function changeCardOpen(next: boolean): void {
    if (next && (suppressCardRef.current || peekOverlaid))
      return
    setCardOpen(next)
  }

  function dismissCard(): void {
    suppressCardRef.current = true
    setCardOpen(false)
  }

  if (!resolved) {
    return (
      <span
        className={cn(BASE_TOKEN_CLASS, UNRESOLVED_TOKEN_CLASS, 'bg-muted/60 text-muted-foreground underline decoration-dotted underline-offset-2', className)}
        title={t('references.unknownTooltip', { kind: reference.kind })}
      >
        {reference.id}
      </span>
    )
  }

  // Clicking peeks, which keeps the reader where they were.
  // Without a peek context the tag falls back to navigating.
  const target = peek ? () => peek.open(reference) : resolved.open
  const activate = target
    ? () => {
        dismissCard()
        target()
      }
    : undefined
  const tokenStyle = { '--tag-type': resolved.accent ?? 'var(--muted-foreground)' } as CSSProperties
  const tokenClass = cn(
    BASE_TOKEN_CLASS,
    // Ink on a tint of the type's colour, the same ground a node's card takes on the map.
    // No strip or box, so a paragraph dense with names reads as marked-up text rather than a row of fences.
    'bg-[color-mix(in_oklab,var(--tag-type)_14%,transparent)] text-foreground hover:bg-[color-mix(in_oklab,var(--tag-type)_26%,transparent)]',
    activate && 'cursor-pointer',
    className,
  )

  return (
    <HoverCard open={cardOpen && !peekOverlaid} onOpenChange={changeCardOpen} openDelay={200} closeDelay={100}>
      <HoverCardTrigger asChild>
        {activate
          ? (
              // A span acting as a button, because WebKit sets a real button inline-block whatever its class says,
              // and an inline-block tag cannot wrap with the sentence it sits in.
              <span
                role="button"
                tabIndex={0}
                onClick={activate}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    activate()
                  }
                }}
                onPointerLeave={() => { suppressCardRef.current = false }}
                className={cn(tokenClass, 'outline-none focus-visible:ring-2 focus-visible:ring-ring')}
                style={tokenStyle}
              >
                {resolved.title}
              </span>
            )
          : (
              <span className={tokenClass} style={tokenStyle}>{resolved.title}</span>
            )}
      </HoverCardTrigger>
      <HoverCardContent align="start" side="top" className="w-72 space-y-1.5 p-3">
        <ReferenceCard resolved={resolved} onOpen={dismissCard} />
      </HoverCardContent>
    </HoverCard>
  )
}

/** Shorthand for the many surfaces that already hold a typed `NodeId` field. */
export function NodeReferenceTag({ nodeId, className }: { nodeId: NodeId, className?: string }) {
  const reference = useMemo(() => ({ kind: NODE_REFERENCE_KIND, id: nodeId }), [nodeId])
  return <ReferenceTag reference={reference} {...(className ? { className } : {})} />
}

function ReferenceCard({ resolved, onOpen }: { resolved: ResolvedReference, onOpen: () => void }) {
  return (
    <>
      {resolved.badge && <div>{resolved.badge}</div>}
      <p className="text-sm font-medium text-foreground">{resolved.title}</p>
      {resolved.description && (
        <p className="line-clamp-4 text-xs leading-relaxed text-muted-foreground"><ReferenceLabel text={resolved.description} /></p>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-1.5">
        <span className="truncate font-mono text-2xs text-muted-foreground">{resolved.reference.id}</span>
        {resolved.open && (
          // Leaving the surface is an explicit action, never a stray click.
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0 text-2xs"
            onClick={() => {
              onOpen()
              resolved.open?.()
            }}
          >
            {resolved.openIcon}
            {resolved.openLabel}
          </Button>
        )}
      </div>
    </>
  )
}
