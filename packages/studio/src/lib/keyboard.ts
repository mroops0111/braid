/** Whether a key press lands in a field someone is typing in, which no surface shortcut may take. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

/** What counts as an overlay that owns the keyboard while it is open: a dialog, a menu, or a listbox. */
const OVERLAY_SELECTOR = '[role="dialog"], [role="menu"], [role="listbox"]'

/** Whether a key press comes from inside a dialog, menu or listbox, which owns the keyboard while it is open. */
export function isInsideOverlay(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(OVERLAY_SELECTOR) !== null
}

/**
 * Whether a dialog, menu or listbox is open anywhere on the page, so a surface's keys leave it to that first.
 * Radix unmounts each of them when it closes, so being in the page means being open.
 */
export function isOverlayOpen(): boolean {
  return document.querySelector(OVERLAY_SELECTOR) !== null
}
