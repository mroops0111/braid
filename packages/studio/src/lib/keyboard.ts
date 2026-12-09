/** Whether a key press lands in a field someone is typing in, which no surface shortcut may take. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

/** Whether a key press comes from inside a dialog or menu, which owns the keyboard while it is open. */
export function isInsideOverlay(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('[role="dialog"], [role="menu"]') !== null
}

/**
 * Whether a dialog, menu or listbox is open anywhere on the page, so a surface's keys leave it to that first.
 * Radix unmounts each of them when it closes, so being in the page means being open.
 */
export function isOverlayOpen(): boolean {
  return document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') !== null
}
