import { afterEach, describe, expect, it, vi } from 'vitest'

// The test environment has no DOM, so a minimal element stands in, with only what the checks read.
class FakeElement {
  constructor(readonly tagName: string, readonly isContentEditable = false, readonly insideOf: string | null = null) {}

  closest(selector: string): FakeElement | null {
    return this.insideOf !== null && selector.includes(`[role="${this.insideOf}"]`) ? this : null
  }
}
vi.stubGlobal('HTMLElement', FakeElement)

/** A stand-in element, typed as the event target the checks take. */
function element(tagName: string, isContentEditable = false, insideOf: string | null = null): EventTarget {
  return new FakeElement(tagName, isContentEditable, insideOf) as unknown as EventTarget
}

const { isInsideOverlay, isOverlayOpen, isTypingTarget } = await import('../../src/lib/keyboard')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.stubGlobal('HTMLElement', FakeElement)
})

describe('isTypingTarget', () => {
  it('takes fields and editable text as typing, and anything else as not', () => {
    expect(isTypingTarget(element('INPUT'))).toBe(true)
    expect(isTypingTarget(element('TEXTAREA'))).toBe(true)
    expect(isTypingTarget(element('DIV', true))).toBe(true)
    expect(isTypingTarget(element('BUTTON'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })
})

describe('isInsideOverlay', () => {
  it('finds a dialog, menu or listbox around the target', () => {
    expect(isInsideOverlay(element('BUTTON', false, 'dialog'))).toBe(true)
    expect(isInsideOverlay(element('DIV', false, 'listbox'))).toBe(true)
    expect(isInsideOverlay(element('BUTTON'))).toBe(false)
  })
})

describe('isOverlayOpen', () => {
  it('asks the page for the same overlays', () => {
    const querySelector = vi.fn(() => ({}))
    vi.stubGlobal('document', { querySelector })
    expect(isOverlayOpen()).toBe(true)
    expect(querySelector).toHaveBeenCalledWith('[role="dialog"], [role="menu"], [role="listbox"]')
  })
})
