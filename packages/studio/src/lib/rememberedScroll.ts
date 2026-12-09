import { useCallback } from 'react'

/**
 * Where each scrolled column was left, by a key naming what it showed.
 *
 * Module scope rather than component state, because the column unmounts when the reader leaves its surface,
 * and coming back from the map should land where they left the answer, not at its top.
 * Never persisted. A reload starts every column at its top, as a fresh page would.
 */
const positions = new Map<string, number>()

export function rememberScroll(key: string, top: number): void {
  positions.set(key, top)
}

export function recallScroll(key: string): number | undefined {
  return positions.get(key)
}

export function forgetScrollPositions(): void {
  positions.clear()
}

/**
 * The position to restore now, or null while the content is still too short to reach it.
 *
 * An answer arrives in pieces,
 * so restoring before it is tall enough would clamp to its end and the reader would land short of where they were.
 */
export function restorableTop(saved: number, scrollHeight: number, clientHeight: number): number | null {
  if (saved <= 0)
    return null
  return scrollHeight - clientHeight >= saved ? saved : null
}

/**
 * A ref for a scrolling element that keeps its position under `key` across unmounts.
 *
 * The position is saved on every scroll, and restored once the content is tall enough to hold it.
 * Anything the reader does first (a wheel, a touch, a key) wins over the restore,
 * so a late-arriving block never yanks the column away from where they have since moved.
 */
export function useRememberedScroll(key: string | null): (element: HTMLElement | null) => (() => void) | undefined {
  return useCallback((element: HTMLElement | null) => {
    if (!element || key === null)
      return undefined
    let pending: number | null = recallScroll(key) ?? null

    const tryRestore = (): void => {
      if (pending === null)
        return
      const top = restorableTop(pending, element.scrollHeight, element.clientHeight)
      if (top === null)
        return
      pending = null
      element.scrollTop = top
    }
    const onScroll = (): void => {
      // A scroll while a restore waits is the browser clamping a shorter column, not the reader, so it is not saved.
      if (pending === null)
        rememberScroll(key, element.scrollTop)
    }
    const onReaderInput = (): void => {
      pending = null
    }

    const resize = new ResizeObserver(tryRestore)
    resize.observe(element)
    for (const child of Array.from(element.children))
      resize.observe(child)
    // Blocks are added as the answer streams in, and a new child may be what makes the column tall enough.
    const mutations = new MutationObserver(() => {
      for (const child of Array.from(element.children))
        resize.observe(child)
      tryRestore()
    })
    mutations.observe(element, { childList: true })
    element.addEventListener('scroll', onScroll, { passive: true })
    element.addEventListener('wheel', onReaderInput, { passive: true })
    element.addEventListener('touchstart', onReaderInput, { passive: true })
    element.addEventListener('keydown', onReaderInput)
    // Dragging the scrollbar sends neither wheel nor touch, only a pointer press on the column.
    element.addEventListener('pointerdown', onReaderInput, { passive: true })
    tryRestore()

    return () => {
      resize.disconnect()
      mutations.disconnect()
      element.removeEventListener('scroll', onScroll)
      element.removeEventListener('wheel', onReaderInput)
      element.removeEventListener('touchstart', onReaderInput)
      element.removeEventListener('keydown', onReaderInput)
      element.removeEventListener('pointerdown', onReaderInput)
    }
  }, [key])
}
