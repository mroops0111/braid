import type { Measure } from './layout'
import { useEffect, useState } from 'react'

let context: CanvasRenderingContext2D | null = null

/** Measures with a shared canvas, the same way the browser will set the text. */
export const measureText: Measure = (text, font) => {
  context ??= document.createElement('canvas').getContext('2d')
  if (!context)
    return text.length * 7
  context.font = font
  return context.measureText(text).width
}

export const SANS = '"Braid Middle Dot", "Braid Sans", "Overpass Variable", "Noto Sans TC Variable", system-ui, sans-serif'
/** The font a line's label is set in, as `.map-edge-label` sets it. */
export const EDGE_LABEL_FONT = `600 11px ${SANS}`

/**
 * False until the web fonts have loaded.
 * Titles wrap by measured width, and measuring the fallback font would wrap them for a face that never shows.
 */
export function useFontsReady(): boolean {
  const [ready, setReady] = useState(() => typeof document === 'undefined' || document.fonts.status === 'loaded')
  useEffect(() => {
    if (ready)
      return
    let live = true
    void document.fonts.ready.then(() => {
      if (live)
        setReady(true)
    })
    return () => {
      live = false
    }
  }, [ready])
  return ready
}
