import { useSyncExternalStore } from 'react'

/** Whether a media query matches now, re-rendering when it flips. False outside a browser. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined')
        return () => {}
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
    () => false,
  )
}

/** Below Tailwind's `md`, where the rail becomes a drawer and panes stack. */
export const COMPACT_QUERY = '(max-width: 767px)'
/** Below Tailwind's `lg`, where the rail folds to icons so the surface keeps its width. */
export const NARROW_QUERY = '(max-width: 1023px)'
