import type { PagedList } from '@/lib/pagedList'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNearView } from '@/lib/incrementalRows'

/**
 * The foot of a list read a page at a time.
 *
 * It asks for the next page as it nears view, the way the graph table grows its rows,
 * and spins while a page is on its way, the mark Studio puts on anything it is still fetching.
 * How much is loaded sits in the list's band instead, since the next page is asked for before this foot comes into view.
 * A list with nothing further renders nothing.
 */
export function PageSentinel({ list }: {
  list: Pick<PagedList<unknown>, 'hasMore' | 'isFetchingMore' | 'loadMore'>
}) {
  const { t } = useTranslation()
  // `loadMore` changes as each page starts and lands, so the sentinel observes afresh after a page arrives,
  // and one still in view fires again rather than waiting for a scroll.
  const sentinelRef = useNearView(list.loadMore, list.hasMore, '300px 0px')

  if (!list.hasMore)
    return null
  return (
    // Held at one height whether or not it spins, so the rows above do not shift as a page starts and lands.
    <div ref={sentinelRef} className="flex h-9 items-center justify-center gap-1.5 text-2xs text-muted-foreground" aria-live="polite">
      {list.isFetchingMore && (
        <>
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {t('common.pageLoading')}
        </>
      )}
    </div>
  )
}
