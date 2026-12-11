import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { scrollParent } from '@/lib/incrementalRows'

/**
 * The foot of a list read a page at a time.
 *
 * It asks for the next page as it nears view, the way the graph table grows its rows,
 * and says how much of the list is loaded, so a reader knows there is more below without counting.
 * A list that fits on one page says nothing, since there is nothing further to tell.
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
    <div ref={sentinelRef} className="px-4 py-2 text-center text-2xs text-muted-foreground">
      {loading ? t('common.pageLoading') : t('common.pageLoaded', { loaded, total })}
    </div>
  )
}
