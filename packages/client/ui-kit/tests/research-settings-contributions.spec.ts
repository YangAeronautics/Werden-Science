// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { ResearchSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/research-settings.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
const roots: ReturnType<typeof createRoot>[] = []
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()))
  document.body.innerHTML = ''
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

it('keeps a contributed settings tab selected and renders its content', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const draw = (includeContribution: boolean) => root.render(createElement(ResearchSettings, {
    embedded: true,
    skin: 'studio',
    colorMode: 'system',
    density: 'default',
    onSkinChange: () => undefined,
    onColorModeChange: () => undefined,
    onDensityChange: () => undefined,
    settingsSections: includeContribution ? [{ id: 'runtime-env', label: '本地工具与运行时', content: createElement('p', null, 'DIGUP_RUNTIME_SECTION_TEST') }] : [],
    initialTab: 'workflow',
  }))
  await act(async () => draw(true))

  const runtimeTab = host.querySelector<HTMLButtonElement>('[data-slot="research-settings-tab"][data-tab="contribution:runtime-env"]')
  expect(runtimeTab).not.toBeNull()
  await act(async () => runtimeTab?.click())

  expect(runtimeTab?.getAttribute('aria-current')).toBe('page')
  expect(host.querySelector('[data-slot="research-settings-section"]')?.textContent).toContain('DIGUP_RUNTIME_SECTION_TEST')
  expect(host.querySelector('[data-slot="research-settings"] h2')?.textContent).toBe('本地工具与运行时')
  await act(async () => draw(false))
  expect(runtimeTab?.isConnected).toBe(false)
  expect(host.querySelector('[data-slot="research-settings-section"]')).toBeNull()
  expect(host.querySelector('[data-slot="research-settings-missing"]')).not.toBeNull()
  expect(host.textContent).not.toContain('DIGUP_RUNTIME_SECTION_TEST')
})


it('dismisses the journal list before closing the parent settings on Escape', async () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  function Harness() {
    const [open, setOpen] = useState(true)
    return createElement(ResearchSettings, {
      open,
      onOpenChange: setOpen,
      skin: 'studio',
      colorMode: 'system',
      density: 'default',
      onSkinChange: () => undefined,
      onColorModeChange: () => undefined,
      onDensityChange: () => undefined,
      initialTab: 'workflow',
    })
  }
  await act(async () => root.render(createElement(Harness)))
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="默认目标期刊版面"]')!
  expect(trigger).not.toBeNull()
  await act(async () => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true })))
  const options = host.querySelector('[data-slot="select-content"]')!
  expect(options?.textContent).toContain('Science')
  const escape = (target: EventTarget, repeat = false) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true, repeat }))
  await act(async () => escape(options))
  expect(host.querySelector('[data-slot="select-content"]')).toBeNull()
  expect(host.querySelector('[data-slot="research-settings"]')).not.toBeNull()
  await act(async () => escape(trigger, true))
  expect(host.querySelector('[data-slot="research-settings"]')).not.toBeNull()
  await act(async () => escape(trigger))
  expect(host.querySelector('[data-slot="research-settings"]')).toBeNull()
})
