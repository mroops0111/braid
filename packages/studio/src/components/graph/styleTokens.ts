/**
 * Shared visual tokens for the map and table views.
 * Anything that must match across `GraphMap`, `GraphTablePage`,
 * and `NodeDetailPanel` lives here so the three stay in lockstep.
 * In particular the aside width decides how far the map pans a selection clear of its drawer.
 *
 * Tailwind class strings stay inline at the call site.
 * Only raw values referenced from multiple files get a const here.
 */

/**
 * Fixed width of the right-side node detail aside, in px.
 * Matches the studio's "Inspector" panel-width tier, `w-96` = 24rem = 384px,
 * so it stays on the same 12-divisible grid, as Rail (48), Nav (240), and List (288).
 */
export const NODE_DETAIL_ASIDE_WIDTH = 384

/**
 * Width classes for a detail aside that always overlays its surface, as the map's drawer does.
 * Below `md` the drawer takes the whole width, since a 384px panel would leave a sliver of map
 * too narrow to read beside it.
 */
/**
 * The detail sheet itself, the same wherever a node or record is read beside a surface:
 * a card ground behind a 3px ink edge. Where it lies over the surface it adds `shadow-sheet`.
 */
export const SHEET_CLASS = 'flex flex-col border-l-[3px] border-rule bg-card'

export const OVERLAY_ASIDE_CLASS = `${SHEET_CLASS} absolute inset-y-0 right-0 z-10 w-full shadow-sheet md:w-96`

/**
 * Classes for a detail aside that sits beside its surface from `xl` up and overlays it below,
 * so a narrow window keeps the table readable instead of squeezing it to a strip.
 * The surrounding row must be `relative`.
 */
export const DOCKED_ASIDE_CLASS = `${SHEET_CLASS} absolute inset-y-0 right-0 z-20 w-full shadow-sheet md:w-96 xl:static xl:z-auto xl:shrink-0 xl:shadow-none`

/** How wide the detail aside is drawn inside a pane this wide, for code that pans content clear of it. */
export function detailAsideWidth(paneWidth: number): number {
  const wide = typeof window === 'undefined' || window.matchMedia('(min-width: 768px)').matches
  return wide ? Math.min(NODE_DETAIL_ASIDE_WIDTH, paneWidth) : paneWidth
}
