// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ModelRoutingSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/model-settings.tsx'
import { ResearchSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/research-settings.tsx'
import { ResearchWorkbench } from '../src/client/registry/blocks/agent-ui/research-workbench/research-workbench.tsx'
import type { ModelSettingsData } from '../src/client/registry/blocks/agent-ui/research-workbench/library-contract.ts'
import type {
  ResearchSettingsSection,
  ResearchSettingsTab,
} from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'
import { useLibraryEngines } from '../src/client/use-library-engines.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
})

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()))
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const roots: Array<ReturnType<typeof createRoot>> = []

async function mount(node: ReactElement) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(node)
  })
  return {
    host,
    rerender: async (next: ReactElement) => {
      await act(async () => {
        root.render(next)
      })
    },
    unmount: async () => {
      const index = roots.indexOf(root)
      if (index !== -1) roots.splice(index, 1)
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

const SETTINGS_SHELL = {
  skin: 'studio',
  colorMode: 'light',
  density: 'default',
  onSkinChange: () => undefined,
  onColorModeChange: () => undefined,
  onDensityChange: () => undefined,
} as const

const RUNTIME_SECTION: ResearchSettingsSection = {
  id: 'runtime-env',
  label: '本地工具与运行时',
  content: createElement('p', { 'data-testid': 'runtime-section' }, '运行时环境内容'),
}

/** 浮层层级取自类名里的 `z-50` / `z-20`，断言的是数值关系而不是具体字面量。 */
function layerOf(element: Element | null): number {
  for (const token of (element?.className ?? '').split(/\s+/)) {
    const match = /^z-\[(\d+)\]$/.exec(token) ?? /^z-(\d+)$/.exec(token)
    if (match?.[1]) return Number(match[1])
  }
  return Number.NaN
}

describe('ResearchSettings contributed sections', () => {
  it('switches to the contributed pane and stays there when the tab is clicked again', async () => {
    const view = await mount(
      createElement(ResearchSettings, {
        ...SETTINGS_SHELL,
        open: true,
        initialTab: 'profile',
        settingsSections: [RUNTIME_SECTION],
      })
    )
    // Before the click the built-in page owns the pane.
    expect(view.host.querySelector('[data-slot="research-settings-section"]')).toBeNull()

    const tab = view.host.querySelector<HTMLButtonElement>('[data-tab="contribution:runtime-env"]')
    expect(tab).toBeTruthy()
    await act(async () => {
      tab!.click()
    })

    expect(view.host.querySelector('[data-testid="runtime-section"]')?.textContent).toBe('运行时环境内容')
    expect(
      view.host.querySelector('[data-slot="research-settings-tab"][aria-current="page"]')?.getAttribute('data-tab')
    ).toBe('contribution:runtime-env')
    expect(view.host.querySelector('[data-slot="research-settings"] h2')?.textContent).toBe('本地工具与运行时')

    // 旧实现会在 effect 里把未知 id 回落成 initialTab，导致「再点也不换页」。
    await act(async () => {
      view.host.querySelector<HTMLButtonElement>('[data-tab="contribution:runtime-env"]')!.click()
    })
    expect(view.host.querySelector('[data-testid="runtime-section"]')).toBeTruthy()
    expect(view.host.querySelector('[data-slot="research-settings-missing"]')).toBeNull()

    await view.unmount()
    expect(document.querySelector('[data-slot="research-settings"]')).toBeNull()
  })

  it('renders an explicit empty state when the contributed section is gone instead of another page', async () => {
    const view = await mount(
      createElement(ResearchSettings, {
        ...SETTINGS_SHELL,
        open: true,
        initialTab: 'profile',
        settingsSections: [RUNTIME_SECTION],
      })
    )
    await act(async () => {
      view.host.querySelector<HTMLButtonElement>('[data-tab="contribution:runtime-env"]')!.click()
    })
    expect(view.host.querySelector('[data-testid="runtime-section"]')).toBeTruthy()

    // 子组件被停用后同一个 id 不再有内容：必须写明未就绪，不能静默显示别的页。
    await view.rerender(
      createElement(ResearchSettings, {
        ...SETTINGS_SHELL,
        open: true,
        initialTab: 'profile',
        settingsSections: [],
      })
    )
    const empty = view.host.querySelector('[data-slot="research-settings-missing"]')
    expect(empty).toBeTruthy()
    expect(empty?.textContent).toContain('这个设置分区尚未就绪')
    expect(empty?.textContent).toContain('contribution:runtime-env')
    expect(view.host.querySelector('[data-slot="research-settings-section"]')).toBeNull()
    expect(view.host.querySelector('[data-testid="runtime-section"]')).toBeNull()
    // 没有回落到初始内置页（内置页用 SettingsCard 画内容，这里一个都不该有）。
    expect(view.host.querySelectorAll('[data-slot="settings-card"]')).toHaveLength(0)

    await view.unmount()
  })

  it('lists every contributed section next to the built-in tabs', async () => {
    const view = await mount(
      createElement(ResearchSettings, {
        ...SETTINGS_SHELL,
        open: true,
        settingsSections: [RUNTIME_SECTION, { id: 'research-insights', label: '轨迹与洞察', content: null }],
      })
    )
    const tabs = [...view.host.querySelectorAll('[data-slot="research-settings-tab"]')].map((node) =>
      node.getAttribute('data-tab')
    )
    expect(tabs).toContain('contribution:runtime-env')
    expect(tabs).toContain('contribution:research-insights')
    expect(tabs).toContain('models')
    await view.unmount()
  })
})

describe('merged cloud-account line stays intact', () => {
  it('renders the account tab and the host drawer notice together', async () => {
    // 本分支从更早的 main 分出，而 origin/main 已合入云账号线。合并时必须两边都留：
    // 账号页签（新）与窄屏抽屉提示（我们的）不能互相盖掉。
    const view = await mount(
      createElement(ResearchSettings, {
        ...SETTINGS_SHELL,
        open: true,
        initialTab: 'account',
        hostDrawerNotice: '宿主未提供收起抽屉的接口，请手动收起左栏。',
        account: {
          status: 'offline_degraded',
          apiConfigured: true,
          providerId: 'werden-cloud',
          degradedReason: '云账号服务不可达',
          oidc: {
            phase: 'error',
            error: { code: 'OIDC_DISCOVERY_FAILED', message: '无法连接科研账号服务，请检查网络后重试。' },
            accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
          },
        },
      })
    )

    expect(view.host.querySelector('[data-slot="research-settings-drawer-notice"]')).not.toBeNull()
    const account = view.host.querySelector('[data-slot="research-settings-account"]')
    expect(account).not.toBeNull()
    expect(account!.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('error')
    expect(account!.textContent).toContain('登录未完成')
    expect(account!.textContent).toContain('科研账号服务暂时不可用，请稍后重试。')
    expect(account!.textContent).not.toContain('无法连接科研账号服务，请检查网络后重试。')

    await view.unmount()
  })
})

describe('settings modal overlay scope', () => {
  const modelSettings: ModelSettingsData = {
    models: [
      {
        id: 'deepseek-chat',
        label: 'DeepSeek · DeepSeek Chat',
        provider: 'deepseek-official',
        providerName: 'DeepSeek',
        name: 'DeepSeek Chat',
      },
    ],
    // 未接 host 写入时模型选择器是 disabled 的，打不开 Popover。
    onPreferences: () => undefined,
  }

  it('mounts the model picker inside the modal-scoped portal above the settings card', async () => {
    const view = await mount(
      createElement(ResearchWorkbench, {
        composer: null,
        modelSettings,
        settingsRequest: { nonce: 1, tab: 'models' },
      })
    )
    await flush()

    const backdrop = view.host.querySelector('[data-slot="research-settings-backdrop"]')
    const card = view.host.querySelector('[data-slot="research-settings-modal-layer"]')
    const portal = backdrop?.querySelector('[data-werden-portal]')
    expect(backdrop).toBeTruthy()
    expect(card).toBeTruthy()
    expect(portal).toBeTruthy()
    // 浮层必须压在设置卡片之上（旧实现挂在舞台 z-40，被 z-50 背板盖住）。
    expect(layerOf(portal)).toBeGreaterThan(layerOf(card))

    const trigger = view.host.querySelector<HTMLButtonElement>(
      '[data-slot="research-settings"] button[role="combobox"]'
    )
    expect(trigger).toBeTruthy()
    await act(async () => {
      trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger!.click()
    })

    // 设置里的模型选择器把 data-slot 覆写成了 `model-picker`。
    const content = portal!.querySelector('[data-slot="model-picker"]')
    expect(content).toBeTruthy()
    // 浮层没有逃到宿主页面 / 舞台侧浮层里。
    expect(document.querySelector('[data-slot="model-picker"]')).toBe(content)
    expect(view.host.querySelector('[data-slot="research-settings-backdrop"] [data-slot="model-picker"]')).toBe(
      content
    )

    await act(async () => {
      trigger!.click()
    })
    expect(view.host.querySelector('[data-slot="model-picker"]')).toBeNull()

    await view.unmount()
  })

  it('removes the modal-scoped portal again when the settings dialog closes', async () => {
    const view = await mount(
      createElement(ResearchWorkbench, {
        composer: null,
        modelSettings,
        settingsRequest: { nonce: 2, tab: 'models' },
      })
    )
    await flush()
    expect(view.host.querySelectorAll('[data-werden-portal]')).toHaveLength(2)

    await act(async () => {
      view.host.querySelector<HTMLButtonElement>('[data-slot="research-settings-close"]')!.click()
    })

    expect(view.host.querySelector('[data-slot="research-settings-backdrop"]')).toBeNull()
    expect(view.host.querySelectorAll('[data-werden-portal]')).toHaveLength(1)

    await view.unmount()
  })
})

describe('settings collapsible rows', () => {
  const cases: Array<{ tab: ResearchSettingsTab; label: string; shows: (host: HTMLElement) => Element | null }> = [
    {
      tab: 'models',
      label: '高级连接配置',
      shows: (host) => host.querySelector('input[aria-label="视觉接口地址"]'),
    },
    {
      tab: 'engines',
      label: '高级配置',
      // #88 收敛为 MinerU 云端唯一，展开后只剩 Python 解释器这一个覆盖项；
      // 「本地 MinerU 命令」字段已随该契约删除。
      shows: (host) => host.querySelector('input[aria-label="Python OCR 解释器"]'),
    },
    {
      tab: 'storage',
      label: '高级与诊断信息',
      shows: (host) =>
        [...host.querySelectorAll('button')].find((node) => node.textContent?.includes('复制诊断摘要')) ?? null,
    },
  ]

  for (const item of cases) {
    it(`expands 「${item.label}」 from the row label slot`, async () => {
      const view = await mount(
        createElement(ResearchSettings, {
          ...SETTINGS_SHELL,
          open: true,
          initialTab: item.tab,
          modelSettings: { models: [] },
        })
      )

      const triggers = [
        ...view.host.querySelectorAll<HTMLButtonElement>(
          '[data-slot="settings-row"] [data-slot="settings-collapsible-trigger"]'
        ),
      ]
      const trigger = triggers.find((node) => node.textContent?.includes(item.label))
      expect(trigger).toBeTruthy()
      expect(trigger?.getAttribute('aria-expanded')).toBe('false')
      expect(item.shows(view.host)).toBeNull()

      await act(async () => {
        trigger!.click()
      })

      expect(trigger?.getAttribute('aria-expanded')).toBe('true')
      expect(item.shows(view.host)).toBeTruthy()

      await view.unmount()
      expect(document.querySelector('[data-slot="settings-collapsible-trigger"]')).toBeNull()
    })
  }
})

describe('reasoning depth write path', () => {
  const catalog = {
    default: { provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'low' },
    routableProviders: ['deepseek-official'],
    groups: [
      {
        id: 'deepseek-official',
        name: 'DeepSeek',
        models: [
          {
            id: 'deepseek-chat',
            name: 'DeepSeek Chat',
            reasoning: {
              efforts: [
                { id: 'low', name: 'Low' },
                { id: 'xhigh', name: 'Xhigh' },
              ],
              defaultEffort: 'low',
            },
          },
        ],
      },
    ],
  }

  function radio(host: HTMLElement, name: string) {
    return [
      ...host.querySelectorAll<HTMLButtonElement>('[data-slot="segmented-control-item"]'),
    ].find((node) => node.textContent?.trim() === name)
  }

  function Harness() {
    const engine = useLibraryEngines({ enabled: true, modelCatalog: catalog as never })
    return createElement(ModelRoutingSettings, { data: engine.modelSettings })
  }

  async function mountHarness() {
    const writes: unknown[] = []
    let release: ((response: Response) => void) | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const route = String(input).split('/werden/api/')[1] ?? ''
        if (init?.method === 'PUT' && route === 'models/default') {
          writes.push(init.body ? JSON.parse(String(init.body)) : undefined)
          return new Promise<Response>((resolve) => {
            release = resolve
          })
        }
        if (route === 'settings/engines') {
          return Promise.resolve(
            json({
              mineruApiKey: { configured: false },
              visionApiKey: { configured: false },
              autoIngest: true,
              allowCloudUpload: false,
              mineruChannel: 'auto',
              digupDownloadSource: 'huggingface',
              defaultModel: '',
              visionModel: '',
              degraded: false,
            })
          )
        }
        if (route === 'ingest/status') {
          return Promise.resolve(
            json({
              paused: false,
              running: false,
              done: 0,
              total: 0,
              jobs: [],
              digup: { tier: 'R1', mode: 'semantic', degraded: false },
              reason: null,
            })
          )
        }
        return Promise.resolve(json({}))
      })
    )
    const view = await mount(createElement(Harness))
    await flush()
    return { view, writes, release: () => release }
  }

  it('fills the clicked level optimistically and accepts the host answer as final', async () => {
    const { view, writes, release } = await mountHarness()
    expect(radio(view.host, 'Low')?.getAttribute('aria-checked')).toBe('true')

    await act(async () => {
      radio(view.host, 'Xhigh')?.click()
    })
    // 宿主回值还没到，界面已经切到 Xhigh；旧实现会一直停在 Low。
    expect(radio(view.host, 'Xhigh')?.getAttribute('aria-checked')).toBe('true')
    expect(writes[0]).toMatchObject({
      provider: 'deepseek-official',
      model: 'deepseek-chat',
      reasoningEffort: 'xhigh',
    })

    release()?.(
      json({ selected: { provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'xhigh' } })
    )
    await flush()
    expect(radio(view.host, 'Xhigh')?.getAttribute('aria-checked')).toBe('true')
    expect(view.host.textContent).toContain('推理档位已更新')

    await view.unmount()
  })

  it('rolls back and reports the host error code when the write is rejected', async () => {
    const { view, release } = await mountHarness()

    await act(async () => {
      radio(view.host, 'Xhigh')?.click()
    })
    expect(radio(view.host, 'Xhigh')?.getAttribute('aria-checked')).toBe('true')

    release()?.(json({ message: '档位非法', code: 'INVALID_REASONING_EFFORT' }, 400))
    await flush()

    expect(radio(view.host, 'Low')?.getAttribute('aria-checked')).toBe('true')
    expect(radio(view.host, 'Xhigh')?.getAttribute('aria-checked')).toBe('false')
    // 失败必须可见，不能提示成"已更新"。
    expect(view.host.textContent).toContain('推理档位未能保存')
    expect(view.host.textContent).toContain('INVALID_REASONING_EFFORT')
    expect(view.host.textContent).not.toContain('推理档位已更新')

    await view.unmount()
  })

  it('adopts the effort the host reports even when it differs from the click', async () => {
    const { view, release } = await mountHarness()

    await act(async () => {
      radio(view.host, 'Xhigh')?.click()
    })
    release()?.(json({ selected: { provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'low' } }))
    await flush()

    expect(radio(view.host, 'Low')?.getAttribute('aria-checked')).toBe('true')

    await view.unmount()
  })
})

describe('default model: pin versus follow the DSH host', () => {
  /** 宿主当前目录默认与固定选择刻意不同，才能证明「固定」不靠解析结果冒充。 */
  const catalog = {
    default: { provider: 'deepseek-official', model: 'deepseek-chat' },
    defaultPinned: true,
    routableProviders: ['deepseek-official', 'relay'],
    groups: [
      { id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
      { id: 'relay', name: 'Relay', models: [{ id: 'auto/gpt-6.2-astra', name: 'GPT-6.2 Astra' }] },
    ],
  }

  function Harness() {
    const engine = useLibraryEngines({ enabled: true, modelCatalog: catalog as never })
    return createElement(ModelRoutingSettings, { data: engine.modelSettings })
  }

  const trigger = (host: HTMLElement) =>
    host.querySelector<HTMLButtonElement>('button[role="combobox"][aria-label="跟随 DSH 宿主默认"]')

  async function openFollowItem(host: HTMLElement) {
    const button = trigger(host)
    expect(button).toBeTruthy()
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      button!.click()
    })
    const follow = document.querySelector<HTMLButtonElement>('[data-slot="model-picker-follow"]')
    expect(follow).toBeTruthy()
    return follow!
  }

  async function mountHarness() {
    const writes: unknown[] = []
    const signals: AbortSignal[] = []
    let release: ((response: Response) => void) | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const route = String(input).split('/werden/api/')[1] ?? ''
        if (init?.signal) signals.push(init.signal)
        if (init?.method === 'PUT' && route === 'models/default') {
          writes.push(init.body ? JSON.parse(String(init.body)) : undefined)
          return new Promise<Response>((resolve) => {
            release = resolve
          })
        }
        if (route === 'settings/engines') {
          return Promise.resolve(
            json({
              mineruApiKey: { configured: false },
              visionApiKey: { configured: false },
              autoIngest: true,
              allowCloudUpload: false,
              mineruChannel: 'auto',
              digupDownloadSource: 'huggingface',
              defaultModel: 'relay/auto/gpt-6.2-astra',
              visionModel: '',
              degraded: false,
            })
          )
        }
        if (route === 'ingest/status') {
          return Promise.resolve(
            json({
              paused: false,
              running: false,
              done: 0,
              total: 0,
              jobs: [],
              digup: { tier: 'R1', mode: 'semantic', degraded: false },
              reason: null,
            })
          )
        }
        return Promise.resolve(json({}))
      })
    )
    const view = await mount(createElement(Harness))
    await flush()
    return { view, writes, signals, release: () => release }
  }

  it('shows the pinned model while still naming the host default it would follow', async () => {
    const { view } = await mountHarness()
    // 固定的是 Relay，宿主当前默认是 DeepSeek：不能显示成宿主解析结果。
    expect(trigger(view.host)?.textContent).toContain('Relay · GPT-6.2 Astra')

    const follow = await openFollowItem(view.host)
    expect(follow.textContent).toContain('跟随 DSH 宿主默认')
    // 只读副文案告诉用户跟随之后实际会用哪个模型。
    expect(follow.textContent).toContain('当前：DeepSeek · DeepSeek Chat')

    await view.unmount()
  })

  it('clears the pin optimistically, keeps the server answer, and sends an explicit null', async () => {
    const { view, writes, release } = await mountHarness()

    const follow = await openFollowItem(view.host)
    await act(async () => {
      follow.click()
    })
    // 服务端还没回：界面已经不再显示具体模型。
    expect(trigger(view.host)?.textContent).toContain('跟随 DSH 宿主默认')
    expect(writes[0]).toEqual({ selection: null })

    release()?.(json({ selected: null, following: true }))
    await flush()

    expect(trigger(view.host)?.textContent).toContain('跟随 DSH 宿主默认')
    expect(trigger(view.host)?.textContent).not.toContain('Relay · GPT-6.2 Astra')
    expect(view.host.textContent).toContain('已改为跟随 DSH 宿主默认')

    await view.unmount()
  })

  it('rolls back and shows the host error code when the clear is rejected', async () => {
    const { view, release } = await mountHarness()

    const follow = await openFollowItem(view.host)
    await act(async () => {
      follow.click()
    })
    expect(trigger(view.host)?.textContent).toContain('跟随 DSH 宿主默认')

    release()?.(json({ message: '清除失败', code: 'INVALID_ARGS' }, 400))
    await flush()

    // 回滚到原来的固定模型，并如实报错（带错误码）。
    expect(trigger(view.host)?.textContent).toContain('Relay · GPT-6.2 Astra')
    expect(view.host.textContent).toContain('未能改为跟随宿主默认')
    expect(view.host.textContent).toContain('INVALID_ARGS')
    expect(view.host.textContent).not.toContain('已改为跟随 DSH 宿主默认')

    await view.unmount()
  })

  it('aborts the pending clear on unmount', async () => {
    const { view, signals, release } = await mountHarness()

    const follow = await openFollowItem(view.host)
    await act(async () => {
      follow.click()
    })
    expect(signals.length).toBeGreaterThan(0)

    await view.unmount()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    // 卸载后到达的响应不能改状态，也不能抛出未处理拒绝。
    release()?.(json({ selected: null, following: true }))
    await flush()
    expect(document.body.textContent).not.toContain('已改为跟随 DSH 宿主默认')
  })
})
