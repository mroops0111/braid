import type { Page } from '@braidhq/schema'
import type { QueryKey } from '@tanstack/react-query'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

/**
 * Where the next page starts, which is everything loaded so far, or undefined once every item is.
 *
 * Counted from what came back rather than from a page size, so a server that changes its default still reads on correctly.
 */
export function nextOffset(pages: readonly Page<unknown>[]): number | undefined {
  const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
  const total = pages.at(-1)?.total ?? 0
  const lastEmpty = pages.at(-1)?.items.length === 0
  return loaded < total && !lastEmpty ? loaded : undefined
}

/** A list read a page at a time from the server, as `usePagedList` hands it to the page that shows it. */
export interface PagedList<T, P extends Page<T> = Page<T>> {
  items: T[]
  total: number
  /** The first page, for anything the server sends beside its items. */
  first: P | undefined
  /** No page has arrived yet, and one is on its way. */
  isLoading: boolean
  /** No page and no error yet, whether or not a fetch is under way. */
  isPending: boolean
  /** Any page of this list is on its way, the first, the next, or a refetch. */
  isFetching: boolean
  error: Error | null
  hasMore: boolean
  isFetchingMore: boolean
  loadMore: () => void
  /** Fetches every loaded page again, for a retry after the list failed. */
  refetch: () => Promise<unknown>
}

/**
 * How much of a list is in hand, for the band above it, or undefined while its first page is on its way.
 *
 * Undefined rather than zero of zero, so the band says nothing until it has a number worth reading.
 */
export function pageCountOf(list: Pick<PagedList<unknown>, 'isLoading' | 'items' | 'total'>): { loaded: number, total: number } | undefined {
  return list.isLoading ? undefined : { loaded: list.items.length, total: list.total }
}

/**
 * A list read a page at a time from the server, as one growing list.
 *
 * The first page carries the total, so a reader sees how far the list goes before scrolling into it.
 * The key is the list's own, so invalidating it by prefix starts it again from the first page.
 */
export function usePagedList<T, P extends Page<T> = Page<T>>(options: {
  queryKey: QueryKey
  fetchPage: (offset: number) => Promise<P>
  enabled?: boolean
}): PagedList<T, P> {
  const query = useInfiniteQuery({
    queryKey: options.queryKey,
    queryFn: ({ pageParam }) => options.fetchPage(pageParam),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) => nextOffset(pages),
    enabled: options.enabled ?? true,
  })
  const pages = query.data?.pages
  const items = useMemo(() => (pages ?? []).flatMap(page => page.items), [pages])
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query
  // A no-op while no further page is to be had or one is already on its way, so a sentinel that fires twice asks once.
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage)
      void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])
  return {
    items,
    total: pages?.at(-1)?.total ?? 0,
    first: pages?.[0],
    isLoading: query.isLoading,
    isPending: query.isPending,
    isFetching: query.isFetching,
    error: query.error,
    hasMore: hasNextPage,
    isFetchingMore: isFetchingNextPage,
    loadMore,
    refetch: query.refetch,
  }
}
