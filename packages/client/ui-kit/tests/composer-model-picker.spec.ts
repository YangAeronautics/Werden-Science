// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import {
  ComposerModelPicker,
  type ComposerModelProvider,
} from '../src/client/registry/blocks/agent-ui/composer-panel.tsx'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const RELAY: ComposerModelProvider = {
  id: 'relay',
  name: 'Relay',
  models: [
    { id: 'cheap', name: '最便宜优先 · routing group' },
    { id: 'sol-r', name: 'GPT-6.2 Sol · routing group' },
    {
      id: 'astra-r',
      name: 'GPT-6.2 Astra · routing group',
      reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] },
    },
    { id: 'opus-r', name: 'Claude Opus 5.5 · routing group' },
    { id: 'sol-p', name: 'GPT-6.2 Sol · CPA-Pool' },
    { id: 'astra-p', name: 'GPT-6.2 Astra · CPA-Pool' },
    { id: 'opus-p', name: 'Claude Opus 5.5 · CPA-Pool' },
  ],
}

async function mount(providers: ComposerModelProvider[], modelId: string) {
  const onModelChange = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(createElement(ComposerModelPicker, {
      providers,
      modelId,
      catalogMode: true,
      onModelChange,
      onReasoningEffortChange: () => undefined,
    }))
  })
  return { host, root, onModelChange }
}

async function openPicker(root: Root) {
  const trigger = [...document.body.querySelectorAll('button')].find(button => button.getAttribute('aria-haspopup') === 'dialog')
  expect(trigger).toBeTruthy()
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    trigger!.click()
  })
  expect(root).toBeTruthy()
  return trigger!
}

function groupLabels(): string[] {
  return [...document.querySelectorAll('[data-slot="composer-model-group"]')].map(node => node.textContent ?? '')
}

function rowLabels(): string[] {
  // Each model row is a padded container; the label lives beside the full-row hit target.
  const rows = document.querySelectorAll('[data-slot="composer-model-row"]')
  return [...rows].map(row => row.querySelector(':scope > span .truncate')?.textContent ?? '')
}

async function unmount(root: Root, host: HTMLElement) {
  await act(async () => { root.unmount() })
  host.remove()
  document.body.replaceChildren()
}

it('groups repeated routing pools and keeps the full name on the trigger', async () => {
  const view = await mount([RELAY], 'astra-r')
  try {
    const trigger = await openPicker(view.root)
    // The workbench portal layer is pointer-events-none; the picker must opt back in.
    expect(document.querySelector('[data-slot="popover-content"]')?.className).toContain('pointer-events-auto')
    expect(trigger.textContent).toContain('GPT-6.2 Astra · routing group')
    expect(groupLabels()).toEqual(['routing group', 'CPA-Pool'])
    expect(rowLabels()).toEqual([
      '最便宜优先',
      'GPT-6.2 Sol',
      'GPT-6.2 Astra',
      'Claude Opus 5.5',
      'GPT-6.2 Sol',
      'GPT-6.2 Astra',
      'Claude Opus 5.5',
    ])
    const list = document.querySelector('[data-slot="composer-model-list"]')
    expect(list?.className).toContain('overflow-y-auto')
    expect(list?.className).toContain('min-h-0')
    expect(list?.parentElement?.className).toContain('min-h-0')
    expect(list?.parentElement?.className).toContain('overflow-hidden')
    const fullName = list?.querySelector('[data-slot="composer-model-select"][title="GPT-6.2 Astra · routing group"]')
    expect(fullName).toBeTruthy()
    const reasoning = list?.querySelectorAll('button[aria-label^="推理等级："]')
    expect(Array.from(reasoning ?? [], button => button.textContent)).toEqual(['Default'])
    expect(reasoning?.[0]?.closest('[data-slot="composer-model-row"]')).toBe(
      fullName?.closest('[data-slot="composer-model-row"]'),
    )
  } finally {
    await unmount(view.root, view.host)
  }
})

it('leaves a one-off dotted name on a single row', async () => {
  const view = await mount(
    [{ id: 'lab', name: 'Lab', models: [{ id: 'solo', name: 'Claude · Haiku' }, { id: 'plain', name: 'DeepSeek V4' }] }],
    'solo',
  )
  try {
    await openPicker(view.root)
    expect(groupLabels()).toEqual([])
    expect(rowLabels()).toEqual(['Claude · Haiku', 'DeepSeek V4'])
  } finally {
    await unmount(view.root, view.host)
  }
})

it('groups a search by provider and pool', async () => {
  const view = await mount([RELAY], 'astra-r')
  try {
    await openPicker(view.root)
    const search = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('搜索'))
    await act(async () => { search?.click() })
    const input = document.querySelector('input')
    expect(input).toBeTruthy()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, 'Astra')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(groupLabels()).toEqual(['Relay · routing group', 'Relay · CPA-Pool'])
    expect(rowLabels()).toEqual(['GPT-6.2 Astra', 'GPT-6.2 Astra'])
  } finally {
    await unmount(view.root, view.host)
  }
})

it('scrolls the model list on a mouse press-drag and keeps the click from selecting', async () => {
  const view = await mount([RELAY], 'cheap')
  try {
    await openPicker(view.root)
    const list = document.querySelector<HTMLDivElement>('[data-slot="composer-model-list"]')
    expect(list).toBeTruthy()
    list!.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 240, bottom: 280, width: 240, height: 280, toJSON() { return {} },
    })
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 220 })
    const pointer = (type: string, clientY: number) => new PointerEvent(type, {
      bubbles: true, button: 0, clientX: 20, clientY, pointerId: 1, pointerType: 'mouse',
    })
    list!.dispatchEvent(pointer('pointerdown', 120))
    list!.dispatchEvent(pointer('pointermove', 70))
    expect(list!.scrollTop).toBe(50)
    const row = list!.querySelector('[data-slot="composer-model-row"][data-model-id="opus-r"] button[data-slot="composer-model-select"]')
    await act(async () => { row?.click() })
    expect(view.onModelChange).not.toHaveBeenCalled()

    list!.dispatchEvent(pointer('pointerdown', 80))
    list!.dispatchEvent(pointer('pointermove', 78))
    list!.dispatchEvent(pointer('pointerup', 78))
    await act(async () => { row?.click() })
    expect(view.onModelChange).toHaveBeenCalledWith('opus-r')
  } finally {
    await unmount(view.root, view.host)
  }
})

it('selects a model from the whole row hit area and closes the picker', async () => {
  const view = await mount([RELAY], 'cheap')
  try {
    await openPicker(view.root)
    const row = document.querySelector('[data-slot="composer-model-row"][data-model-id="opus-r"]')
    const hit = row?.querySelector<HTMLButtonElement>('button[data-slot="composer-model-select"]')
    expect(row).toBeTruthy()
    expect(hit).toBeTruthy()
    // The hit target spans the padded row, so clicks beside the label still count.
    expect(hit!.className).toContain('absolute')
    expect(hit!.className).toContain('inset-0')
    await act(async () => { hit!.click() })
    expect(view.onModelChange).toHaveBeenCalledWith('opus-r')
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull()
  } finally {
    await unmount(view.root, view.host)
  }
})

it('closes after picking a model that declares reasoning levels', async () => {
  const view = await mount([RELAY], 'cheap')
  try {
    await openPicker(view.root)
    const hit = document.querySelector<HTMLButtonElement>(
      '[data-slot="composer-model-row"][data-model-id="astra-r"] button[data-slot="composer-model-select"]',
    )
    expect(hit).toBeTruthy()
    await act(async () => { hit!.click() })
    expect(view.onModelChange).toHaveBeenCalledWith('astra-r')
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull()
  } finally {
    await unmount(view.root, view.host)
  }
})

it('keeps the selected row effort control independent from model selection', async () => {
  const view = await mount([RELAY], 'astra-r')
  try {
    await openPicker(view.root)
    const checked = document.querySelector('[data-slot="composer-model-row"][data-model-id="astra-r"]')
    expect(checked?.getAttribute('data-checked')).toBe('true')
    const effort = checked?.querySelector<HTMLButtonElement>('button[aria-label^="推理等级："]')
    expect(effort).toBeTruthy()
    await act(async () => { effort!.click() })
    expect(view.onModelChange).not.toHaveBeenCalled()
    const contents = [...document.querySelectorAll('[data-slot="popover-content"]')]
    expect(contents.length).toBeGreaterThan(0)
    expect(contents.every(node => node.className.includes('pointer-events-auto'))).toBe(true)
  } finally {
    await unmount(view.root, view.host)
  }
})
