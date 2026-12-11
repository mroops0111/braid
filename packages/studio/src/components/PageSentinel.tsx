import { Loader2 } from 'lucide-react'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { scrollParent } from '@/lib/incrementalRows'

/**
 * The foot of a list read a page at a time.
 *
 * It asks for the next page as it nears view, the way the graph table grows its rows,
 * and spins while a page is on its way, the mark Studio puts on anything it is still fetching.
 * How much is loaded sits in the list's band instead, since the next page is asked for before this foot comes into view.
 * A list with nothing further renders nothing.
 */
export function PageSentinel({ loaded, total, hasMore, loading, onReach }: {
  loaded: number
  total: number
  hasMore: boolean
  loading: boolean
  onReach: () => void
}) {
  const { t } = useTranslation()
  // Keyed on `loaded`, so each page observes afresh,
  // and a sentinel still in view after a page arrived fires again rather than waiting for a scroll.
  const sentinelRef = useCallback((element: HTMLElement | null) => {
    if (!element || !hasMore || loaded >= total)
      return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting))
        onReach()
    }, { root: scrollParent(element), rootMargin: '300px 0px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasMore, onReach, loaded, total])

  if (!hasMore)
    return null
  return (
    // Held at one height whether or not it spins, so the rows above do not shift as a page starts and lands.
    <div ref={sentinelRef} className="flex h-9 items-center justify-center gap-1.5 text-2xs text-muted-foreground" aria-live="polite">
      {loading && (
        <>
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {t('common.pageLoading')}
        </>
      )}
    </div>
  )
}
