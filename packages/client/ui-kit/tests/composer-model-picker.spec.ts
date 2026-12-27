// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  ComposerModelPicker,
  type ComposerModelFailure,
  type ComposerModelProvider,
} from '../src/client/registry/blocks/agent-ui/composer-panel.tsx'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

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
  ],
}

/** DSH catalog shape: provider ids and model ids are DSH-owned; nothing here is plugin-registered. */
const DSH_PROVIDERS: ComposerModelProvider[] = [
  {
    id: 'deepseek-account',
    name: 'DeepSeek 账号',
    models: [
      { id: '["deepseek-account","deepseek-v4"]', name: 'DeepSeek V4' },
      {
        id: '["deepseek-account","deepseek-r1"]',
        name: 'DeepSeek R1',
        reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }] },
      },
    ],
  },
  {
    id: 'relay',
    name: 'Relay',
    models: [
      { id: '["relay","cheap"]', name: '最便宜优先 · routing group' },
      { id: '["relay","astra-r"]', name: 'GPT-6.2 Astra · routing group' },
      { id: '["relay","opus-r"]', name: 'Claude Opus 5.5 · routing group' },
    ],
  },
]

const FAILURES: ComposerModelFailure[] = [
  { id: 'openai', name: 'OpenAI', message: '未配置 API Key（401 Unauthorized）' },
]

interface MountProps {
  providers?: ComposerModelProvider[]
  providerFailures?: readonly ComposerModelFailure[]
  modelId?: string
  catalogMode?: boolean
  loading?: boolean
  onOpenDshSettings?: () => void
}

async function mount(props: MountProps) {
  const onModelChange = vi.fn()
  const onReasoningEffortChange = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      createElement(ComposerModelPicker, {
        ...props,
        onModelChange,
        onReasoningEffortChange,
      }),
    )
  })
  return { host, root, onModelChange, onReasoningEffortChange }
}

async function openPicker(_root: Root) {
  const trigger = document.querySelector<HTMLButtonElement>('button[data-slot="composer-model-trigger"]')
  expect(trigger).toBeTruthy()
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    trigger!.click()
  })
  return trigger!
}

function panel() {
  return document.querySelector<HTMLElement>('[data-slot="composer-model-panel"]')
}

function rows() {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="composer-model-row"]')]
}

function rowLabels() {
  return rows().map(row => row.querySelector('[data-slot="composer-model-label"]')?.textContent ?? '')
}

function rowSections() {
  return rows().map(row => row.querySelector('[data-slot="composer-model-section"]')?.textContent ?? null)
}

function headings() {
  return [...document.querySelectorAll('[data-slot="composer-model-group"]')].map(node => node.textContent ?? '')
}

function providerGroups() {
  return [...document.querySelectorAll('[data-slot="composer-model-provider-group"]')].map(
    node => node.getAttribute('data-provider-id'),
  )
}

async function typeSearch(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[role="searchbox"]')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return input
}

async function unmount(root: Root, host: HTMLElement) {
  await act(async () => { root.unmount() })
  host.remove()
  document.body.replaceChildren()
}

it('lists only DSH-provider models with a search-first panel and no cloud/custom source chrome', async () => {
  const view = await mount({ providers: [RELAY], modelId: 'astra-r', catalogMode: true })
  try {
    const trigger = await openPicker(view.root)
    expect(trigger.textContent).toContain('GPT-6.2 Astra · routing group')
    expect(document.querySelector('[data-slot="composer-model-source-tabs"]')).toBeNull()
    expect(document.querySelector('[data-slot="composer-cloud-balance-strip"]')).toBeNull()
    expect(document.querySelector('[data-source-group]')).toBeNull()
    expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0)
    expect(document.querySelector('[data-slot="composer-model-source-badge"]')).toBeNull()

    // Single provider stays compact: no sticky group headings, only a slim caption.
    expect(headings()).toEqual([])
    const caption = document.querySelector('[data-slot="composer-model-single-provider"]')
    expect(caption?.textContent).toContain('Relay')
    expect(caption?.textContent).toContain('5 个模型')
    expect(rowLabels()).toEqual(['最便宜优先', 'GPT-6.2 Sol', 'GPT-6.2 Astra', 'Claude Opus 5.5', 'GPT-6.2 Sol'])
    expect(rowSections()).toEqual(['routing group', 'routing group', 'routing group', 'routing group', 'CPA-Pool'])

    // Panel stays within the viewport and opts back into pointer events inside the portal layer.
    const box = panel()!
    expect(box.className).toContain('pointer-events-auto')
    expect(box.className).toContain('w-[min(22rem,calc(100vw-2rem))]')
    expect(box.className).toContain('max-h-[min(28rem,calc(100vh-6rem))]')
    expect(box.className).toContain('overflow-hidden')
    const list = document.querySelector('[data-slot="composer-model-list"]')
    expect(list?.className).toContain('overflow-y-auto')
    expect(list?.className).toContain('min-h-0')
    expect(document.querySelector('[data-slot="composer-model-footer"]')?.textContent).toContain('模型由 DSH 统一管理 · 共 5 个')

    // Search is always visible, labelled and auto-focused when the panel opens.
    const input = document.querySelector<HTMLInputElement>('input[role="searchbox"]')
    expect(input).toBeTruthy()
    expect(input?.placeholder).toContain('搜索模型或服务商')
    expect(input?.getAttribute('aria-label')).toBe('搜索模型')
    expect(document.activeElement).toBe(input)

    // Current selection is explicit: checked row, full-name title and reasoning pill.
    const checkedRow = rows().find(row => row.getAttribute('data-model-id') === 'astra-r')
    expect(checkedRow?.getAttribute('data-checked')).toBe('true')
    const hit = checkedRow?.querySelector<HTMLButtonElement>('[data-slot="composer-model-select"]')
    expect(hit?.getAttribute('title')).toBe('GPT-6.2 Astra · routing group')
    expect(hit?.getAttribute('aria-pressed')).toBe('true')
    const reasoning = checkedRow?.querySelector<HTMLButtonElement>('button[aria-label^="推理等级："]')
    expect(reasoning?.textContent).toContain('Default')
    expect(reasoning?.closest('[data-slot="composer-model-row"]')).toBe(checkedRow)
  } finally {
    await unmount(view.root, view.host)
  }
})

it('groups by DSH provider in catalog order and selects a model from the row button', async () => {
  const view = await mount({
    providers: DSH_PROVIDERS,
    modelId: '["deepseek-account","deepseek-v4"]',
    catalogMode: true,
  })
  try {
    await openPicker(view.root)
    expect(providerGroups()).toEqual(['deepseek-account', 'relay'])
    expect(headings()[0]).toContain('DeepSeek 账号')
    expect(headings()[0]).toContain('2')
    expect(headings()[1]).toContain('Relay')
    expect(headings()[1]).toContain('3')
    expect(rowLabels()).toEqual(['DeepSeek V4', 'DeepSeek R1', '最便宜优先', 'GPT-6.2 Astra', 'Claude Opus 5.5'])

    const target = rows().find(row => row.getAttribute('data-model-id') === '["relay","opus-r"]')
    const hit = target?.querySelector<HTMLButtonElement>('[data-slot="composer-model-select"]')
    expect(hit).toBeTruthy()
    expect(hit?.className).toContain('flex-1')
    await act(async () => { hit!.click() })
    expect(view.onModelChange).toHaveBeenCalledWith('["relay","opus-r"]')
    expect(panel()).toBeNull()
  } finally {
    await unmount(view.root, view.host)
  }
})

it('search filters across DSH providers, keeps provider headings, and offers a no-result state', async () => {
  const view = await mount({
    providers: DSH_PROVIDERS,
    modelId: '["deepseek-account","deepseek-v4"]',
    catalogMode: true,
  })
  try {
    await openPicker(view.root)
    await typeSearch('astra')
    expect(providerGroups()).toEqual(['relay'])
    expect(headings()).toEqual([expect.stringContaining('Relay')])
    expect(rowLabels()).toEqual(['GPT-6.2 Astra'])
    expect(rowSections()).toEqual(['routing group'])

    // Raw DSH model id is searchable too (model option ids are JSON tuples).
    await typeSearch('opus-r')
    expect(rowLabels()).toEqual(['Claude Opus 5.5'])

    await typeSearch('deepseek')
    expect(providerGroups()).toEqual(['deepseek-account'])
    expect(headings()[0]).toContain('DeepSeek 账号')
    expect(rowLabels()).toEqual(['DeepSeek V4', 'DeepSeek R1'])

    await typeSearch('zzz')
    expect(rows()).toHaveLength(0)
    const empty = document.querySelector('[data-slot="composer-model-empty"]')
    expect(empty?.textContent).toContain('没有匹配「zzz」的模型')
    const clear = [...empty!.querySelectorAll('button')].find(button => button.textContent?.includes('清空搜索'))
    await act(async () => { clear!.click() })
    expect(document.querySelector<HTMLInputElement>('input[role="searchbox"]')?.value).toBe('')
    expect(rows()).toHaveLength(5)
    expect(providerGroups()).toEqual(['deepseek-account', 'relay'])
  } finally {
    await unmount(view.root, view.host)
  }
})

it('explains unavailable providers from DSH failures and routes to DSH settings', async () => {
  const onOpenDshSettings = vi.fn()
  const view = await mount({
    providers: [RELAY],
    modelId: 'astra-r',
    catalogMode: true,
    providerFailures: FAILURES,
    onOpenDshSettings,
  })
  try {
    await openPicker(view.root)
    const failures = document.querySelector('[data-slot="composer-model-failures"]')
    expect(failures?.textContent).toContain('不可用服务商')
    expect(failures?.textContent).toContain('OpenAI')
    expect(failures?.textContent).toContain('未配置 API Key（401 Unauthorized）')
    expect(failures?.textContent).toContain('请在 DSH 设置 → 模型/提供方 中检查该服务商的 API Key 或网络连接后重试。')

    const failureAction = failures?.querySelector<HTMLButtonElement>('[data-slot="composer-model-open-dsh-settings"]')
    expect(failureAction).toBeTruthy()
expect(failureAction!.textContent).toContain('返回 DSH 主界面')
    await act(async () => { failureAction!.click() })
    expect(onOpenDshSettings).toHaveBeenCalledTimes(1)
    expect(panel()).toBeNull()

    await openPicker(view.root)
    const footerAction = document.querySelector<HTMLButtonElement>('[data-slot="composer-model-open-dsh-settings-footer"]')
    expect(footerAction).toBeTruthy()
expect(footerAction!.textContent).toContain('返回 DSH 主界面')
    await act(async () => { footerAction!.click() })
    expect(onOpenDshSettings).toHaveBeenCalledTimes(2)
  } finally {
    await unmount(view.root, view.host)
  }
})

it('without a DSH settings callback, failure hints stay textual and no settings buttons are rendered', async () => {
  const view = await mount({
    providers: [RELAY],
    modelId: 'astra-r',
    catalogMode: true,
    providerFailures: FAILURES,
  })
  try {
    await openPicker(view.root)
    const failures = document.querySelector('[data-slot="composer-model-failures"]')
    expect(failures?.textContent).toContain('请在 DSH 设置 → 模型/提供方 完成配置后重试。')
    expect(document.querySelector('[data-slot="composer-model-open-dsh-settings"]')).toBeNull()
    expect(document.querySelector('[data-slot="composer-model-open-dsh-settings-footer"]')).toBeNull()
  } finally {
    await unmount(view.root, view.host)
  }
})

it('empty DSH catalog keeps the trigger openable and guides to DSH settings', async () => {
  const onOpenDshSettings = vi.fn()
  const view = await mount({ providers: [], modelId: '', catalogMode: true, onOpenDshSettings })
  try {
    const trigger = document.querySelector<HTMLButtonElement>('button[data-slot="composer-model-trigger"]')!
    expect(trigger.textContent).toContain('暂无可用模型')
    expect(trigger.disabled).toBe(false)
    await openPicker(view.root)
    const empty = document.querySelector('[data-slot="composer-model-empty"]')
    expect(empty?.textContent).toContain('DSH 中还没有可用模型')
    expect(empty?.textContent).toContain('请在 DSH 设置 → 模型/提供方 配置服务商与 API Key')
    const action = empty?.querySelector<HTMLButtonElement>('[data-slot="composer-model-open-dsh-settings"]')
    expect(action).toBeTruthy()
expect(action!.textContent).toContain('返回 DSH 主界面')
    await act(async () => { action!.click() })
    expect(onOpenDshSettings).toHaveBeenCalledTimes(1)
    expect(panel()).toBeNull()
  } finally {
    await unmount(view.root, view.host)
  }
})

it('empty DSH catalog without callback shows the plain DSH hint only', async () => {
  const view = await mount({ providers: [], modelId: '', catalogMode: true })
  try {
    await openPicker(view.root)
    const empty = document.querySelector('[data-slot="composer-model-empty"]')
    expect(empty?.textContent).toContain('DSH 中还没有可用模型')
    expect(empty?.textContent).toContain('请在 DSH 设置 → 模型/提供方 完成配置后重试。')
    expect(document.querySelector('[data-slot="composer-model-open-dsh-settings"]')).toBeNull()
    expect(headings()).toEqual([])
    expect(rows()).toHaveLength(0)
  } finally {
    await unmount(view.root, view.host)
  }
})

it('shows a loading status while the DSH catalog is pending', async () => {
  const view = await mount({ providers: [], modelId: '', catalogMode: true, loading: true })
  try {
    const trigger = document.querySelector<HTMLButtonElement>('button[data-slot="composer-model-trigger"]')!
    expect(trigger.textContent).toContain('正在加载模型…')
    await openPicker(view.root)
    const loading = document.querySelector('[data-slot="composer-model-loading"]')
    expect(loading?.getAttribute('role')).toBe('status')
    expect(loading?.textContent).toContain('正在加载 DSH 模型')
    expect(document.querySelector('[data-slot="composer-model-footer"]')?.textContent).toContain('正在加载 DSH 模型…')
  } finally {
    await unmount(view.root, view.host)
  }
})

it('keyboard: search autofocus, Arrow/Home/End navigation, and Escape clears the query before closing', async () => {
  const view = await mount({
    providers: DSH_PROVIDERS,
    modelId: '["deepseek-account","deepseek-v4"]',
    catalogMode: true,
  })
  try {
    await openPicker(view.root)
    const input = document.querySelector<HTMLInputElement>('input[role="searchbox"]')!
    expect(document.activeElement).toBe(input)

    const press = async (target: Element, key: string) => {
      await act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      })
    }
    await press(input, 'ArrowDown')
    const options = () => [...document.querySelectorAll<HTMLButtonElement>('[data-slot="composer-model-select"]')]
    expect(document.activeElement).toBe(options()[0])
    await press(document.activeElement!, 'ArrowDown')
    expect(document.activeElement).toBe(options()[1])
    await press(document.activeElement!, 'End')
    expect(document.activeElement).toBe(options().at(-1))
    await press(document.activeElement!, 'Home')
    expect(document.activeElement).toBe(options()[0])
    await press(document.activeElement!, 'ArrowUp')
    expect(document.activeElement).toBe(options()[0])

    // Escape with an active query clears the search and keeps the panel open.
    await typeSearch('astra')
    expect(rowLabels()).toEqual(['GPT-6.2 Astra'])
    await press(document.activeElement!, 'Escape')
    expect(document.querySelector<HTMLInputElement>('input[role="searchbox"]')?.value).toBe('')
    expect(panel()).not.toBeNull()
    expect(rowLabels()).toHaveLength(5)

    // Escape on a cleared search closes the panel and returns focus to the trigger button.
    await press(document.activeElement!, 'Escape')
    expect(panel()).toBeNull()
    // W590 regression: closing unmounts the panel immediately — no lingering data-state="closed" node.
    expect(document.querySelectorAll('[data-slot="composer-model-panel"]')).toHaveLength(0)
    expect(document.querySelector('[data-slot="composer-model-panel"][data-state="closed"]')).toBeNull()
    expect(document.activeElement).toBe(
      document.querySelector('button[data-slot="composer-model-trigger"]'),
    )
  } finally {
    await unmount(view.root, view.host)
  }
})

it('Escape follows React state, not the DOM value: input-event clear closes on the first Esc; a DOM-only clear does not', async () => {
  const view = await mount({
    providers: DSH_PROVIDERS,
    modelId: '["deepseek-account","deepseek-v4"]',
    catalogMode: true,
  })
  const press = async (target: Element, key: string) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })
  }
  try {
    // Path A: the query is cleared through a real input event → React state is empty →
    // a single Escape closes the panel and returns focus to the trigger.
    await openPicker(view.root)
    await typeSearch('astra')
    expect(rowLabels()).toEqual(['GPT-6.2 Astra'])
    await typeSearch('')
    expect(panel()).not.toBeNull()
    expect(rowLabels()).toHaveLength(5)
    const inputA = document.querySelector<HTMLInputElement>('input[role="searchbox"]')!
    inputA.focus()
    await press(inputA, 'Escape')
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(
      document.querySelector('button[data-slot="composer-model-trigger"]'),
    )

    // Path B: only the DOM value is emptied (no input event) → the component state still holds the query.
    // First Escape must clear the state-based query (panel stays, all rows return), second closes & returns focus.
    await openPicker(view.root)
    await typeSearch('astra')
    expect(rowLabels()).toEqual(['GPT-6.2 Astra'])
    const inputB = document.querySelector<HTMLInputElement>('input[role="searchbox"]')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(inputB, '')
    })
    expect(inputB.value).toBe('')
    inputB.focus()
    await press(inputB, 'Escape')
    expect(panel()).not.toBeNull()
    expect(rowLabels()).toHaveLength(5)
    expect(document.querySelector<HTMLInputElement>('input[role="searchbox"]')?.value).toBe('')
    await press(document.activeElement!, 'Escape')
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(
      document.querySelector('button[data-slot="composer-model-trigger"]'),
    )
  } finally {
    await unmount(view.root, view.host)
  }
})

it('keeps the selected row reasoning control independent from model selection', async () => {
  const view = await mount({
    providers: DSH_PROVIDERS,
    modelId: '["deepseek-account","deepseek-r1"]',
    catalogMode: true,
  })
  try {
    await openPicker(view.root)
    const checked = rows().find(row => row.getAttribute('data-model-id') === '["deepseek-account","deepseek-r1"]')
    expect(checked?.getAttribute('data-checked')).toBe('true')
    const effort = checked?.querySelector<HTMLButtonElement>('button[aria-label^="推理等级："]')
    expect(effort).toBeTruthy()
    await act(async () => {
      effort!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      effort!.click()
    })
    expect(view.onModelChange).not.toHaveBeenCalled()
    expect(panel()).not.toBeNull()
    const radios = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
    expect(radios.map(radio => radio.textContent)).toEqual(['Default', '低', '高'])
    await act(async () => { radios[1]!.click() })
    expect(view.onReasoningEffortChange).toHaveBeenCalledWith('low')
    expect(view.onModelChange).not.toHaveBeenCalled()
  } finally {
    await unmount(view.root, view.host)
  }
})

it('scrolls the model list on a mouse press-drag and keeps the click from selecting', async () => {
  const view = await mount({ providers: [RELAY], modelId: 'cheap', catalogMode: true })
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
    const row = rows()
      .find(item => item.getAttribute('data-model-id') === 'opus-r')
      ?.querySelector<HTMLButtonElement>('button[data-slot="composer-model-select"]')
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


