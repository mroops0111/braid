import { describe, expect, it } from 'vitest'
import { growWindow, INITIAL_ROWS, ROW_STEP, rowsToRender } from '@/lib/incrementalRows'

describe('rowsToRender', () => {
  it('draws the first window of a long list', () => {
    expect(rowsToRender(INITIAL_ROWS, 1021, -1)).toBe(INITIAL_ROWS)
  })

  it('draws a short list whole', () => {
    expect(rowsToRender(INITIAL_ROWS, 40, -1)).toBe(40)
  })

  it('reaches a selected row beyond the window, rounded up to a whole step', () => {
    expect(rowsToRender(INITIAL_ROWS, 1021, 400)).toBe(3 * ROW_STEP)
    expect(rowsToRender(INITIAL_ROWS, 1021, 449)).toBe(3 * ROW_STEP)
    expect(rowsToRender(INITIAL_ROWS, 1021, 450)).toBe(4 * ROW_STEP)
  })

  it('never draws past the end for a selected row near it', () => {
    expect(rowsToRender(INITIAL_ROWS, 1021, 1020)).toBe(1021)
  })

  it('keeps rows the reader already scrolled into when the selection sits above them', () => {
    expect(rowsToRender(600, 1021, 10)).toBe(600)
  })

  it('shrinks with a list narrowed by focus', () => {
    expect(rowsToRender(600, 12, -1)).toBe(12)
  })
})

describe('growWindow', () => {
  it('adds one step', () => {
    expect(growWindow(150, 1021)).toBe(150 + ROW_STEP)
  })

  it('stops at the end of the list', () => {
    expect(growWindow(900, 1021)).toBe(1021)
  })
})
