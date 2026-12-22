// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ComposerModelPicker,
  type ComposerModelProvider,
} from '../src/client/registry/blocks/agent-ui/composer-panel.tsx'
import {
  mountResearchSurface,
  type MountedResearchSurface,
  type ResearchSurfaceData,
} from '../src/client/research-surface.tsx'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeAll(() => {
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
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

const mountedSurfaces: Array<{ surface: MountedResearchSurface; sidebar: HTMLElement; stage: HTMLElement }> = []
const mountedRoots: Array<{ root: Root; host: HTMLElement }> = []

afterEach(async () => {
  while (mountedSurfaces.length > 0) {
    const entry = mountedSurfaces.pop()!
    await act(async () => entry.surface.unmount())
    entry.sidebar.remove()
    entry.stage.remove()
  }
  while (mountedRoots.length > 0) {
    const entry = mountedRoots.pop()!
    await act(async () => entry.root.unmount())
    entry.host.remove()
  }
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const THREE_GROUP_PROVIDERS: ComposerModelProvider[] = [
  {
    id: 'werden-cloud',
    name: 'Werden 云模型',
    sourceGroup: 'werden-cloud',
    models: [
      { id: '["werden-cloud","claude-sonnet-4-6"]', name: 'Claude 4.6 Sonnet', family: 'claude', tag: '高缓存' },
      { id: '["werden-cloud","gpt-5.4"]', name: 'GPT-5.4', family: 'openai' },
      { id: '["werden-cloud","deepseek-v3.2"]', name: 'DeepSeek V3.2', family: 'deepseek', tag: '官方闲时5折' },
    ],
  },
  {
    id: 'deepseek-account',
    name: 'DeepSeek 账号',
    sourceGroup: 'dsh-official',
    models: [
      { id: '["deepseek-account","deepseek-v3.2"]', name: 'DeepSeek V3.2' },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama',
    sourceGroup: 'custom',
    models: [
      { id: '["ollama","qwen3-32b"]', name: 'Qwen3 32B' },
    ],
  },
]

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Three-group ComposerModelPicker', () => {
  it('separates Werden 云 (with family rail & bottom balance strip), DSH 官方, and 自配模型, and labels cross-group search', async () => {
    const onOpenAuth = vi.fn()
    const onModelChange = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mountedRoots.push({ root, host })

    await act(async () => {
      root.render(
        createElement(ComposerModelPicker, {
          providers: THREE_GROUP_PROVIDERS,
          modelId: '["werden-cloud","claude-sonnet-4-6"]',
          catalogMode: true,
          onModelChange,
          onReasoningEffortChange: () => undefined,
          accountBanner: {
            status: 'unauthenticated',
            onOpenAuth,
          },
        }),
      )
    })

    // Trigger pill displays cloud badge and selected cloud model name
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
    expect(trigger).toBeTruthy()
    expect(trigger.textContent).toContain('Claude 4.6 Sonnet')
    expect(trigger.querySelector('[data-slot="composer-model-source-badge"]')?.textContent).toBe('云')

    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.click()
    })

    // All three source group tabs exist
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-slot="composer-model-source-tabs"] button')]
    expect(tabs.map(t => t.getAttribute('data-source-group'))).toEqual(['werden-cloud', 'dsh-official', 'custom'])

    // Logged-out cloud models remain visible and browsable by family rail
    const familyTabs = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="云模型家族"] button')]
    expect(familyTabs.map(t => t.getAttribute('aria-label'))).toEqual(['Claude', 'OpenAI', 'DeepSeek'])
    expect(document.querySelector('[data-slot="composer-model-list"]')?.textContent).toContain('Claude 4.6 Sonnet')

    // Bottom strip shows login CTA with NO free signup bonus wording
    const strip = document.querySelector('[data-slot="composer-cloud-balance-strip"]')
    expect(strip?.textContent).toContain('未登录云账号')
    expect(strip?.textContent).not.toContain('体验金')
    expect(strip?.textContent).toContain('登录启用云模型')

    // Switch to DSH 官方 tab
    await act(async () => { tabs[1]!.click() })
    expect(document.querySelector('[data-slot="composer-model-list"]')?.textContent).toContain('DeepSeek V3.2')
    expect(document.querySelector('[data-slot="composer-cloud-balance-strip"]')).toBeNull()

    // Switch to 自配模型 tab
    await act(async () => { tabs[2]!.click() })
    expect(document.querySelector('[data-slot="composer-model-list"]')?.textContent).toContain('Qwen3 32B')

    // Cross-group search labels source on headings so duplicate DeepSeek models stay distinct
    const searchBtn = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('搜索'))
    await act(async () => { searchBtn?.click() })
    const searchInput = document.querySelector<HTMLInputElement>('input[placeholder*="跨三组搜索"]')!
    expect(searchInput).toBeTruthy()
    await act(async () => { setNativeInputValue(searchInput, 'DeepSeek') })

    const headings = [...document.querySelectorAll('[data-slot="composer-model-group"]')].map(n => n.textContent ?? '')
    expect(headings).toEqual(['Werden 云 · DeepSeek', 'DSH 官方 · DeepSeek 账号'])

    // Clicking login button from bottom strip fires onOpenAuth
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-slot="composer-cloud-auth-btn"]')?.click()
    })
    expect(onOpenAuth).toHaveBeenCalledOnce()
  })
})

describe('Werden Cloud account UI end-to-end surface wiring', () => {
  function mockBridgeFetch(initialState: NonNullable<ResearchSurfaceData['account']>) {
    let accountState = structuredClone(initialState)
    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    const catalog = {
      default: { provider: 'werden-cloud', model: 'claude-sonnet-4-6' },
      routableProviders: ['werden-cloud', 'deepseek-account'],
      groups: [
        {
          id: 'werden-cloud',
          name: 'Werden 云模型',
          models: [
            { id: 'claude-sonnet-4-6', name: 'Claude 4.6 Sonnet', badge: { text: { zh: '高缓存', en: 'High Cache' }, tone: 'info' } },
          ],
        },
        {
          id: 'deepseek-account',
          name: 'DeepSeek Account',
          models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : undefined
      calls.push({ url, method, body })

      if (url.endsWith('/werden/api/models')) return Response.json(catalog)
      if (url.endsWith('/werden/api/models/default') && method === 'PUT') return Response.json({ selected: body })
      if (url.endsWith('/werden/api/account/register') && method === 'POST') {
        return Response.json({ registered: true }, { status: 201 })
      }
      if (url.endsWith('/werden/api/account/login') && method === 'POST') {
        accountState = {
          status: 'authenticated',
          apiConfigured: true,
          providerId: 'werden-cloud',
          user: { id: 'u-1', email: body.email, username: 'Dr. Lin', accountTier: 'regular', emailVerified: true },
          activeOrg: { id: 'org-p', kind: 'personal', name: '个人钱包', role: 'owner' },
          orgs: [{ id: 'org-p', kind: 'personal', name: '个人钱包', role: 'owner' }],
          wallet: { promoMicroCny: 0, planMicroCny: 0, cashMicroCny: 0, totalMicroCny: 0, invoiceableMicroCny: 0 },
          paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
        }
        return Response.json(accountState)
      }
      if (url.endsWith('/werden/api/account/redeem') && method === 'POST') {
        accountState = {
          ...accountState,
          wallet: {
            promoMicroCny: 0,
            planMicroCny: 0,
            cashMicroCny: 100_000_000,
            totalMicroCny: 100_000_000,
            invoiceableMicroCny: 100_000_000,
          },
        }
        return Response.json({
          redeemed: true,
          bucket: 'cash',
          creditedMicroCny: 100_000_000,
          invoiceable: true,
          wallet: accountState.wallet,
        })
      }
      if (url.endsWith('/werden/api/account/logout') && method === 'POST') {
        accountState = {
          status: 'unauthenticated',
          apiConfigured: true,
          providerId: 'werden-cloud',
          paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
        }
        return Response.json({ loggedOut: true, remoteRevoked: true })
      }
      if (url.endsWith('/werden/api/account/state')) return Response.json(accountState)
      if (url.endsWith('/werden/api/sessions')) return Response.json([])
      if (url.endsWith('/werden/api/mcp')) return Response.json({ servers: [] })
      return Response.json({})
    })

    return { calls }
  }

  async function mountWithAccount(account: ResearchSurfaceData['account']) {
    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)
    let surface!: MountedResearchSurface
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'light',
        onExit: () => undefined,
        onToggleSidebar: () => undefined,
        data: {
          topics: [{ id: 't-1', title: '测试课题', summary: '摘要', nodes: [] }],
          graphNodes: [],
          edges: [],
          ...(account !== undefined ? { account } : {}),
        },
      })
    })
    mountedSurfaces.push({ surface, sidebar, stage })
    return { surface, sidebar, stage }
  }

  it('creates an account, then requires explicit login instead of claiming registration authenticated the user', async () => {
    const { calls } = mockBridgeFetch({
      status: 'unauthenticated',
      apiConfigured: true,
      providerId: 'werden-cloud',
      paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    })
    const { sidebar, stage } = await mountWithAccount({
      status: 'unauthenticated',
      apiConfigured: true,
      providerId: 'werden-cloud',
      paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    })
    const userTrigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      userTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger.click()
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    const dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    const registerTab = dialog.querySelector<HTMLButtonElement>('[data-slot="research-account-tab-register"]')!
    await act(async () => { registerTab.click() })
    const email = dialog.querySelector<HTMLInputElement>('input[type="email"]')!
    const username = dialog.querySelector<HTMLInputElement>('input[type="text"]')!
    const password = dialog.querySelector<HTMLInputElement>('input[type="password"]')!
    await act(async () => {
      setNativeInputValue(email, 'newuser@lab.edu.cn')
      setNativeInputValue(username, 'new_user_1')
      setNativeInputValue(password, 'NewUserStrong123!')
    })
    await act(async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(calls.some(c => c.url.endsWith('/werden/api/account/register') && c.method === 'POST')).toBe(true)
    expect(calls.some(c => c.url.endsWith('/werden/api/account/login'))).toBe(false)
    expect(dialog.textContent).toContain('账号已创建，请用刚设置的密码登录')
    await act(async () => {
      const pwAfterRegister = dialog.querySelector<HTMLInputElement>('input[type="password"]')!
      setNativeInputValue(pwAfterRegister, 'NewUserStrong123!')
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(calls.some(c => c.url.endsWith('/werden/api/account/login') && c.method === 'POST')).toBe(true)
  })

  it('logs in from sidebar user menu, displays zero signup bonus copy, redeems CNY code, and triggers sign-in recovery when logged out', async () => {
    const { calls } = mockBridgeFetch({
      status: 'unauthenticated',
      apiConfigured: true,
      providerId: 'werden-cloud',
      paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    })
    const { sidebar, stage } = await mountWithAccount({
      status: 'unauthenticated',
      apiConfigured: true,
      providerId: 'werden-cloud',
      paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    })

    // Open user menu and verify logged-out badge + login action
    const userTrigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      userTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger.click()
    })
    expect(document.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('登录云账号')
    const loginBtn = document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!
    expect(loginBtn).toBeTruthy()
    await act(async () => { loginBtn.click() })

    // Verify register tab strictly states zero signup bonus (¥0.00)
    const dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    expect(dialog).toBeTruthy()
    const registerTab = dialog.querySelector<HTMLButtonElement>('[data-slot="research-account-tab-register"]')!
    await act(async () => { registerTab.click() })
    expect(dialog.textContent).toContain('初始余额为 ¥0.00')
    expect(dialog.textContent).toContain('不自动赠送体验金')

    // Switch back to login tab and submit credentials
    const loginTab = dialog.querySelector<HTMLButtonElement>('[data-slot="research-account-tab-login"]')!
    await act(async () => { loginTab.click() })
    const emailInput = dialog.querySelector<HTMLInputElement>('input[type="email"]')!
    const pwInput = dialog.querySelector<HTMLInputElement>('input[type="password"]')!
    await act(async () => {
      setNativeInputValue(emailInput, 'lin@lab.edu.cn')
      setNativeInputValue(pwInput, 'strongpass123')
    })
    await act(async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(calls.some(c => c.url.endsWith('/werden/api/account/login'))).toBe(true)

    // Open recharge modal from sidebar user menu, verify ¥0.00 balance badge, and redeem a code
    await act(async () => {
      userTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger.click()
    })
    expect(document.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('¥0.00')
    const rechargeBtn = document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-recharge"]')!
    await act(async () => { rechargeBtn.click() })

    const rechargeDialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    const redeemInput = rechargeDialog.querySelector<HTMLInputElement>('[data-slot="research-account-redeem-input"]')!
    await act(async () => { setNativeInputValue(redeemInput, 'WD-TEST-100') })
    await act(async () => {
      rechargeDialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(calls.some(c => c.url.endsWith('/werden/api/account/redeem'))).toBe(true)
    expect(rechargeDialog.querySelector('[data-slot="research-account-balance-total"]')?.textContent).toBe('¥100.00')

    // Online payment tab reports honest status when wechatPay/alipay are disabled
    const onlineTab = [...rechargeDialog.querySelectorAll('button')].find(b => b.textContent?.includes('在线充值'))!
    await act(async () => { onlineTab.click() })
    expect(rechargeDialog.textContent).toContain('办理中')
  })

  it('hides cloud account UI completely when account is null (werden-account plugin disabled)', async () => {
    mockBridgeFetch({
      status: 'unauthenticated',
      apiConfigured: false,
      providerId: 'werden-cloud',
    })
    const { sidebar, stage } = await mountWithAccount(null)
    expect(sidebar.querySelector('[data-slot="research-sidebar-account-badge"]')).toBeNull()
    expect(stage.querySelector('[data-slot="research-account-dialog"]')).toBeNull()
    expect(stage.querySelector('[data-slot="composer-account-recovery-bar"]')).toBeNull()
  })

  it('surfaces inline recovery bar and falls back to DSH official model on sign-in / quota block', async () => {
    const { calls } = mockBridgeFetch({
      status: 'unauthenticated',
      apiConfigured: true,
      providerId: 'werden-cloud',
      paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    })
    const { stage } = await mountWithAccount({
      status: 'unauthenticated',
      apiConfigured: true,
      providerId: 'werden-cloud',
      paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    })

    // Type a prompt and submit while cloud model is selected and user is logged out
    const textarea = stage.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, '帮我检索最新乘波体文献')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const sendBtn = stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!
    await act(async () => { sendBtn.click() })

    // Recovery bar appears with DSH fallback button
    const recoveryBar = stage.querySelector('[data-slot="composer-account-recovery-bar"]')
    expect(recoveryBar).not.toBeNull()
    const switchBtn = stage.querySelector<HTMLButtonElement>('[data-slot="composer-recovery-switch-dsh"]')!
    expect(switchBtn.textContent).toContain('切回 DSH 自有模型继续')

    await act(async () => { switchBtn.click() })
    expect(
      calls.some(
        c =>
          c.url.endsWith('/werden/api/models/default') &&
          c.method === 'PUT' &&
          (c.body as { provider?: string })?.provider === 'deepseek-account',
      ),
    ).toBe(true)
  })
})
