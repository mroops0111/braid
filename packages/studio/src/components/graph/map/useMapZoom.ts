import type { ZoomBehavior } from 'd3-zoom'
import { select } from 'd3-selection'
import { zoom } from 'd3-zoom'
import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * Pan and zoom for a map drawn in one `<svg>` with one viewport `<g>`, shared by the graph map and every subgraph slice.
 *
 * A layout effect, so the behaviour exists before a fit in the same commit runs; a map that mounts with its data cached is fitted.
 * Double-click is left to the plates, which open on it, rather than zooming.
 * `onReaderMove` hears only pans and zooms the reader made, not the ones code makes to fit.
 */
export function useMapZoom({ enabled, scaleExtent, onReaderMove }: {
  /** False while nothing is drawn, so the behaviour is set up again once the map itself mounts. */
  enabled: boolean
  scaleExtent: readonly [number, number]
  onReaderMove?: () => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const viewportRef = useRef<SVGGElement>(null)
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  const onReaderMoveRef = useRef(onReaderMove)
  onReaderMoveRef.current = onReaderMove
  const [min, max] = scaleExtent

  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!enabled || !svg)
      return
    const behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent([min, max])
      .on('zoom', (event: { transform: { toString: () => string }, sourceEvent: unknown }) => {
        viewportRef.current?.setAttribute('transform', event.transform.toString())
        if (event.sourceEvent)
          onReaderMoveRef.current?.()
      })
    zoomRef.current = behaviour
    select(svg).call(behaviour).on('dblclick.zoom', null)
    return () => {
      select(svg).on('.zoom', null)
    }
  }, [enabled, min, max])

  /** Zooms about the centre by `factor`, as the map's + and − controls do. */
  const zoomBy = useCallback((factor: number): void => {
    if (svgRef.current && zoomRef.current)
      select(svgRef.current).call(zoomRef.current.scaleBy, factor)
  }, [])

  return { svgRef, viewportRef, zoomRef, zoomBy }
}
