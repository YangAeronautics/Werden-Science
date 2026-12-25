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
      if (url.endsWith('/werden/api/account/oidc/login') && method === 'POST') {
        accountState = {
          ...accountState,
          status: 'unauthenticated',
          oidc: {
            phase: 'pending',
            authorizationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/auth?response_type=code&client_id=dsh-web&code_challenge_method=S256&state=test-state',
            accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
          },
        }
        return Response.json(accountState)
      }
      if (url.endsWith('/werden/api/account/oidc/cancel') && method === 'POST') {
        accountState = {
          ...accountState,
          status: 'unauthenticated',
          oidc: {
            phase: 'error',
            error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
            accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
          },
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
      if (url.endsWith('/werden/api/account/refresh') && method === 'POST') return Response.json(accountState)
      if (url.endsWith('/werden/api/account/org') && method === 'POST') return Response.json(accountState)
      if (url.endsWith('/werden/api/account/logout') && method === 'POST') {
        accountState = {
          status: 'unauthenticated',
          apiConfigured: true,
          providerId: 'werden-cloud',
          paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
          oidc: {
            phase: 'unauthenticated',
            registrationEnabled: false,
            accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
          },
        }
        return Response.json({ loggedOut: true, remoteRevoked: true, oidcLoggedOut: true })
      }
      if (url.endsWith('/werden/api/account/state')) return Response.json(accountState)
      if (url.endsWith('/werden/api/sessions')) return Response.json([])
      if (url.endsWith('/werden/api/mcp')) return Response.json({ servers: [] })
      return Response.json({})
    })

    return {
      calls,
      completeLogin: () => {
        accountState = structuredClone(OIDC_AUTH_STATE)
        return accountState
      },
    }
  }

  const OIDC_UNAUTH_STATE: NonNullable<ResearchSurfaceData['account']> = {
    status: 'unauthenticated',
    apiConfigured: true,
    providerId: 'werden-cloud',
    paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    oidc: {
      phase: 'unauthenticated',
      registrationEnabled: false,
      accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
    },
  }
  const OIDC_AUTH_STATE: NonNullable<ResearchSurfaceData['account']> = {
    status: 'authenticated',
    apiConfigured: true,
    providerId: 'werden-cloud',
    user: {
      id: 'oidc-researcher',
      email: 'lin@lab.edu.cn',
      username: '林夏',
      accountTier: 'regular',
      emailVerified: true,
    },
    activeOrg: { id: 'org-p', kind: 'personal', name: '个人钱包', role: 'owner' },
    orgs: [{ id: 'org-p', kind: 'personal', name: '个人钱包', role: 'owner' }],
    wallet: { promoMicroCny: 0, planMicroCny: 0, cashMicroCny: 0, totalMicroCny: 0, invoiceableMicroCny: 0 },
    paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
    oidc: {
      phase: 'authenticated',
      user: { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true },
      registrationEnabled: false,
      accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
    },
  }
  const flushUi = async () => {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 25))
    })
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

  it('uses the standard OIDC flow in the account dialog: no legacy forms or # links, pending and cancel states', async () => {
    const { calls } = mockBridgeFetch(OIDC_UNAUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_UNAUTH_STATE)
    const userTrigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      userTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger.click()
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    let dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    expect(dialog).toBeTruthy()
    expect(dialog.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('unauthenticated')

    // The self-built email/password/register form and dead '#' links are gone.
    expect(dialog.querySelector('input[type="email"]')).toBeNull()
    expect(dialog.querySelector('input[type="password"]')).toBeNull()
    expect(dialog.querySelector('[data-slot="research-account-tab-register"]')).toBeNull()
    expect(dialog.querySelector('[data-slot="research-account-tab-login"]')).toBeNull()
    expect([...dialog.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
    expect(dialog.textContent).not.toContain('忘记密码')
    expect(dialog.textContent).not.toContain('注册并登录')
    expect(dialog.textContent).not.toContain('登录 / 注册科研账号')
    expect(dialog.textContent).not.toContain('注册')
    expect(dialog.textContent).toContain('登录科研账号')

    await act(async () => { dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click() })
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/oidc/login') && c.method === 'POST')).toBe(true)
    dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    expect(dialog.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('pending')
    expect(dialog.textContent).toContain('等待浏览器登录…')
    expect(dialog.querySelector('[data-slot="oidc-reopen-browser"]')).not.toBeNull()
    expect(dialog.querySelector('[data-slot="oidc-cancel-button"]')).not.toBeNull()

    await act(async () => { dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-cancel-button"]')!.click() })
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/oidc/cancel') && c.method === 'POST')).toBe(true)
    dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    expect(dialog.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('cancelled')
    expect(dialog.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('role')).toBe('status')
    expect(dialog.textContent).toContain('已取消登录')
    expect(dialog.textContent).toContain('登录已取消，可随时重新登录。')
    expect(dialog.textContent).toContain('重新登录')
  })

  it('shows the read-only OIDC research account card, keeps wallet/redeem honest, and logs out through the host', async () => {
    const { calls } = mockBridgeFetch(OIDC_AUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_AUTH_STATE)

    const userTrigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      userTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger.click()
    })
    expect(document.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('¥0.00')
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-recharge"]')!.click() })

    let dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    const card = dialog.querySelector('[data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('authenticated')
    expect(card.textContent).toContain('林夏')
    expect(card.textContent).toContain('lin@lab.edu.cn')
    expect(card.textContent).toContain('已验证')
    expect(card.textContent).toContain('管理科研账号（账户控制台）↗')
    expect(card.querySelector('[data-slot="oidc-manage-account"]')).not.toBeNull()
    expect(card.querySelector('[data-slot="oidc-logout"]')?.textContent).toContain('退出科研账号')
    expect(card.querySelector('[data-slot="oidc-logout"]')?.className).toContain('border')
    expect(dialog.querySelector('input[type="email"]')).toBeNull()
    expect(dialog.querySelector('input[type="password"]')).toBeNull()
    expect([...dialog.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
    expect(dialog.textContent).not.toContain('退出云账号')

    const redeemInput = dialog.querySelector<HTMLInputElement>('[data-slot="research-account-redeem-input"]')!
    await act(async () => { setNativeInputValue(redeemInput, 'WD-TEST-100') })
    await act(async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/redeem'))).toBe(true)
    expect(stage.querySelector('[data-slot="research-account-balance-total"]')?.textContent).toBe('¥100.00')

    dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    const onlineTab = [...dialog.querySelectorAll('button')].find(b => b.textContent?.includes('在线充值'))!
    await act(async () => { onlineTab.click() })
    expect(dialog.textContent).toContain('办理中')

    await act(async () => { dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!.click() })
    dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    expect(dialog.querySelector('[data-slot="oidc-logout-confirm"]')).not.toBeNull()
    expect(dialog.textContent).toContain('清除本机 DSH')
    expect(dialog.textContent).toContain('不承诺所有端即时退出')
    expect(calls.some(c => c.url.endsWith('/werden/api/account/logout') && c.method === 'POST')).toBe(false)
    await act(async () => { dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-logout-confirm-button"]')!.click() })
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/logout') && c.method === 'POST')).toBe(true)
    expect(stage.querySelector('[data-slot="research-account-dialog"]')).toBeNull()
  })

  it('polls account/state while OIDC login is pending and switches to the authenticated card automatically', async () => {
    const { calls, completeLogin } = mockBridgeFetch(OIDC_UNAUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_UNAUTH_STATE)
    const userTrigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      userTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger.click()
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    await act(async () => {
      stage.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click()
    })
    await flushUi()
    expect(stage.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('pending')

    completeLogin()
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 1250))
    })
    const card = stage.querySelector('[data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('authenticated')
    expect(card.textContent).toContain('林夏')
    expect(card.textContent).toContain('lin@lab.edu.cn')
    const statePolls = calls.filter(c => c.url.endsWith('/werden/api/account/state'))
    expect(statePolls.length).toBeGreaterThan(0)
    // Tokens never belong to the renderer snapshot.
    expect(JSON.stringify(completeLogin())).not.toMatch(/access_token|refresh_token|id_token/)
  })


  it('keeps registrationEnabled=true from the first snapshot and shows the register-capable login CTA (W264 F1)', async () => {
    const state: NonNullable<ResearchSurfaceData['account']> = {
      ...OIDC_UNAUTH_STATE,
      oidc: {
        phase: 'unauthenticated',
        registrationEnabled: true,
        accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
      },
    }
    mockBridgeFetch(state)
    const { sidebar, stage } = await mountWithAccount(state)
    const trigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.click()
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    const card = stage.querySelector('[data-slot="research-account-dialog"] [data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('unauthenticated')
    expect(card.querySelector('[data-slot="oidc-login-button"]')?.textContent).toContain('登录 / 注册科研账号')
  })

  it('keeps the authenticated OIDC identity when a snapshot refresh omits oidc (W264 F1)', async () => {
    const authNoWallet: NonNullable<ResearchSurfaceData['account']> = {
      status: 'authenticated',
      apiConfigured: false,
      providerId: 'werden-cloud',
      user: { id: 'oidc-researcher', email: 'lin@lab.edu.cn', username: '林夏', accountTier: 'regular', emailVerified: true },
      oidc: {
        phase: 'authenticated',
        user: { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' },
        registrationEnabled: false,
        accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
      },
    }
    mockBridgeFetch(authNoWallet)
    const { surface, sidebar } = await mountWithAccount(authNoWallet)
    // Simulate a snapshot refresh payload from an older host that lacks account.oidc.
    await act(async () => {
      surface.setData({
        topics: [],
        graphNodes: [],
        edges: [],
        account: { status: 'unauthenticated', apiConfigured: false, providerId: 'werden-cloud' },
      })
    })
    await flushUi()
    const trigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.click()
    })
    const menu = document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
    expect(menu.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('已登录')
    expect(menu.textContent).toContain('lin@lab.edu.cn')
    expect(menu.querySelector('[data-slot="research-user-menu-login"]')).toBeNull()
  })

  it('does not overwrite a cancelled OIDC result with a later snapshot that omits oidc (W264 F1)', async () => {
    const cancelled: NonNullable<ResearchSurfaceData['account']> = {
      status: 'unauthenticated',
      apiConfigured: false,
      providerId: 'werden-cloud',
      oidc: {
        phase: 'error',
        error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
        registrationEnabled: false,
        accountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
      },
    }
    mockBridgeFetch(cancelled)
    const { surface, sidebar, stage } = await mountWithAccount(cancelled)
    const trigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.click()
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    let card = stage.querySelector('[data-slot="research-account-dialog"] [data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('cancelled')
    expect(card.getAttribute('role')).toBe('status')

    await act(async () => {
      surface.setData({
        topics: [],
        graphNodes: [],
        edges: [],
        account: { status: 'unauthenticated', apiConfigured: false, providerId: 'werden-cloud' },
      })
    })
    await flushUi()
    card = stage.querySelector('[data-slot="research-account-dialog"] [data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('cancelled')
    expect(card.getAttribute('role')).toBe('status')
    expect(card.textContent).toContain('已取消登录')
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
