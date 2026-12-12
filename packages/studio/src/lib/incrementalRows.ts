import { useCallback, useState } from 'react'

/** Rows drawn at first, enough to fill a tall screen several times over. */
export const INITIAL_ROWS = 150
/** Rows added each time the reader nears the end of what is drawn. */
export const ROW_STEP = 150

/**
 * How many rows to draw.
 *
 * At least what the reader has scrolled into, and never fewer than reach the row at `requiredIndex`,
 * so a row selected elsewhere (on the map, or by a link) is in the table when it opens.
 * The required row rounds up to a whole step, so it does not sit on the last drawn line with nothing after it.
 */
export function rowsToRender(count: number, total: number, requiredIndex: number): number {
  const required = requiredIndex >= 0 ? Math.ceil((requiredIndex + 1) / ROW_STEP) * ROW_STEP : 0
  return Math.min(total, Math.max(count, required))
}

/** The next window after the reader reaches the end of `shown` rows. */
export function growWindow(shown: number, total: number): number {
  return Math.min(total, shown + ROW_STEP)
}

/** The nearest ancestor that scrolls, which is what a sentinel inside it is seen against. */
export function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent)
    if (overflowY === 'auto' || overflowY === 'scroll')
      return parent
  }
  return null
}

/** A callback ref that observes the element it is set on, and cleans up when the element leaves or the ref changes. */
export type NearViewRef = (element: HTMLElement | null) => (() => void) | undefined

/**
 * Calls `onReach` as the element the returned ref is set on comes within `rootMargin` of view.
 *
 * Seen against its nearest scrolling ancestor, so a sentinel at the foot of a list fires as that list scrolls.
 * The ref changes with `onReach`, so a caller that passes a new `onReach` once the list grew observes afresh,
 * and a sentinel still in view after the growth fires again rather than waiting for a scroll.
 */
export function useNearView(onReach: () => void, enabled: boolean, rootMargin: string): NearViewRef {
  return useCallback((element: HTMLElement | null) => {
    if (!element || !enabled)
      return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting))
        onReach()
    }, { root: scrollParent(element), rootMargin })
    observer.observe(element)
    return () => observer.disconnect()
  }, [onReach, enabled, rootMargin])
}

/**
 * Draws a long list a window at a time, growing as a sentinel after the last row nears view.
 *
 * A thousand table rows take long enough to lay out that switching to the table stalls the page,
 * and almost none of them are on screen.
 * Rows stay drawn once drawn, so find in page and scroll position hold.
 */
export function useIncrementalRows(total: number, requiredIndex: number): {
  shown: number
  sentinelRef: NearViewRef
} {
  const [count, setCount] = useState(INITIAL_ROWS)
  const shown = rowsToRender(count, total, requiredIndex)
  // Keyed on `shown`, so each growth hands the sentinel a new ref and it observes afresh.
  const grow = useCallback(() => setCount(growWindow(shown, total)), [shown, total])
  const sentinelRef = useNearView(grow, shown < total, '600px 0px')
  return { shown, sentinelRef }
}
