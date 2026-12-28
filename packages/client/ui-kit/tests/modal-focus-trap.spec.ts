// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  handleModalTabKey,
  useModalFocusTrap,
} from '../src/client/registry/hooks/use-modal-focus-trap.ts'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 120, height: 28, top: 10, left: 10, right: 130, bottom: 38, x: 10, y: 10, toJSON: () => ({}),
  } as DOMRect)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function makeModal(): { modal: HTMLDivElement; buttons: HTMLButtonElement[] } {
  const modal = document.createElement('div')
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  const buttons = ['a', 'b', 'c'].map(id => {
    const btn = document.createElement('button')
    btn.id = id
    btn.textContent = id
    modal.append(btn)
    return btn
  })
  const disabled = document.createElement('button')
  disabled.disabled = true
  modal.append(disabled)
  document.body.append(modal)
  return { modal, buttons }
}

function tabEvent(shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
}

describe('modal focus trap (ui-ux-pro-max accessibility)', () => {
  it('cycles Tab/Shift+Tab within the topmost modal and redirects focus from background', () => {
    const { buttons } = makeModal()
    const [a, b, c] = buttons as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement]

    c.focus()
    const forward = tabEvent()
    expect(handleModalTabKey(forward, document)).toBe(true)
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(a)

    a.focus()
    const backward = tabEvent(true)
    expect(handleModalTabKey(backward, document)).toBe(true)
    expect(backward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(c)

    const outside = document.createElement('button')
    outside.id = 'outside'
    document.body.append(outside)
    outside.focus()
    const rescue = tabEvent()
    expect(handleModalTabKey(rescue, document)).toBe(true)
    expect(rescue.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(a)

    b.focus()
    const middle = tabEvent()
    expect(handleModalTabKey(middle, document)).toBe(false)
    expect(middle.defaultPrevented).toBe(false)
  })

  it('hook attaches document listener while mounted and cleans up on unmount', () => {
    function Host() {
      useModalFocusTrap()
      return createElement('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'data-slot': 'research-settings',
      }, [
        createElement('button', { key: 'a', id: 'h-a' }, 'A'),
        createElement('button', { key: 'b', id: 'h-b' }, 'B'),
      ])
    }
    act(() => {
      root.render(createElement(Host))
    })
    const a = document.getElementById('h-a') as HTMLButtonElement
    const b = document.getElementById('h-b') as HTMLButtonElement
    b.focus()
    const wrapped = tabEvent()
    act(() => {
      document.dispatchEvent(wrapped)
    })
    expect(wrapped.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(a)

    act(() => {
      root.unmount()
    })
    // Re-create root after explicit unmount in this test; afterEach will unmount harmlessly.
    root = createRoot(host)
    const loose = tabEvent()
    b.focus()
    document.dispatchEvent(loose)
    expect(loose.defaultPrevented).toBe(false)
  })

  it('skips controls inside closed <details> while keeping <summary> in the Tab loop', () => {
    const { modal } = makeModal()
    const a = document.getElementById('a') as HTMLButtonElement
    const c = document.getElementById('c') as HTMLButtonElement
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = '高级选项'
    const hiddenBtn = document.createElement('button')
    hiddenBtn.id = 'closed-details-btn'
    hiddenBtn.textContent = '隐藏按钮'
    details.append(summary, hiddenBtn)
    modal.append(details)

    c.focus()
    const toSummary = tabEvent()
    expect(handleModalTabKey(toSummary, document)).toBe(false)

    summary.focus()
    const fromSummary = tabEvent()
    expect(handleModalTabKey(fromSummary, document)).toBe(true)
    expect(fromSummary.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(a)
  })
})
