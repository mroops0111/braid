import type { PagedList } from '@/lib/pagedList'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNearView } from '@/lib/useNearView'

/**
 * The foot of a list read a page at a time.
 *
 * It asks for the next page as it nears view, the way the graph table grows its rows,
 * and spins while a page is on its way, the mark Studio puts on anything it is still fetching.
 * How much is loaded sits in the list's band instead, since the next page is asked for before this foot comes into view.
 * A list with nothing further renders nothing.
 */
export function PageSentinel({ list }: {
  list: Pick<PagedList<unknown>, 'items' | 'hasMore' | 'isFetchingMore' | 'loadMore'>
}) {
  const { t } = useTranslation()
  // Held off while a page is on its way and keyed on how many items are in, so the sentinel observes afresh after each page,
  // and one still in view fires again rather than waiting for a scroll.
  const sentinelRef = useNearView(list.loadMore, list.hasMore && !list.isFetchingMore, '300px 0px', list.items.length)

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
