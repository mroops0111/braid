import { useCallback, useLayoutEffect, useRef } from 'react'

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
 * The ref changes with `rearmKey`, so a caller that keys it on how much is drawn observes afresh once the list grew,
 * and a sentinel still in view after the growth fires again rather than waiting for a scroll.
 * The newest `onReach` is always the one called, and a new one alone does not re-arm the sentinel.
 */
export function useNearView(onReach: () => void, enabled: boolean, rootMargin: string, rearmKey: unknown): NearViewRef {
  const reach = useRef(onReach)
  // Before paint rather than after, so an observer that fires the moment it is attached already sees the newest one.
  useLayoutEffect(() => {
    reach.current = onReach
  }, [onReach])
  // `rearmKey` is a dependency only, so a new key hands out a new ref, which observes afresh.
  return useCallback((element: HTMLElement | null) => {
    if (!element || !enabled)
      return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting))
        reach.current()
    }, { root: scrollParent(element), rootMargin })
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled, rootMargin, rearmKey])
}
