import * as React from 'react'

/**
 * Selector for topmost workbench modal dialogs (settings, first-run, account,
 * review, import/export, etc.). Any visible matching node traps keyboard Tab.
 */
export const MODAL_DIALOG_SELECTOR = [
  '[role="dialog"][aria-modal="true"]',
  '[data-slot="research-settings"][role="dialog"]',
  '[data-slot="research-first-run-modal"]',
].join(', ')

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function isVisibleElement(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
  const closedDetails = el.closest('details:not([open])')
  if (closedDetails && !el.closest('summary')) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function topmostVisibleModal(doc: Document): HTMLElement | null {
  const candidates = [...doc.querySelectorAll<HTMLElement>(MODAL_DIALOG_SELECTOR)]
    .filter(el => isVisibleElement(el))
  return candidates.length > 0 ? candidates[candidates.length - 1]! : null
}

function focusablesInside(modal: HTMLElement): HTMLElement[] {
  return [...modal.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)]
    .filter(el => isVisibleElement(el) && !el.closest('[inert]'))
}

/**
 * Handles a Tab keydown while a modal is visible by cycling focus inside the
 * topmost modal (WCAG modal focus containment). Returns true when prevented.
 */
export function handleModalTabKey(
  event: KeyboardEvent | React.KeyboardEvent,
  doc: Document = document,
): boolean {
  if (event.key !== 'Tab' || event.defaultPrevented) return false
  const modal = topmostVisibleModal(doc)
  if (!modal) return false
  const focusables = focusablesInside(modal)
  const active = doc.activeElement instanceof HTMLElement ? doc.activeElement : null
  const inside = Boolean(active && modal.contains(active))

  if (focusables.length === 0) {
    event.preventDefault()
    if (!modal.hasAttribute('tabindex')) modal.setAttribute('tabindex', '-1')
    modal.focus()
    return true
  }

  if (!inside) {
    event.preventDefault()
    const target = event.shiftKey ? focusables[focusables.length - 1]! : focusables[0]!
    target.focus()
    return true
  }

  const index = active ? focusables.indexOf(active) : -1
  if (index < 0) {
    event.preventDefault()
    const target = event.shiftKey ? focusables[focusables.length - 1]! : focusables[0]!
    target.focus()
    return true
  }

  if (event.shiftKey) {
    if (index === 0) {
      event.preventDefault()
      focusables[focusables.length - 1]!.focus()
      return true
    }
    return false
  }

  if (index === focusables.length - 1) {
    event.preventDefault()
    focusables[0]!.focus()
    return true
  }
  return false
}

/** Document-level keyboard trap for workbench modals; cleaned up on unmount. */
export function useModalFocusTrap(enabled = true): void {
  React.useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      handleModalTabKey(event, document)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [enabled])
}
