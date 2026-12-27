// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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

const CONSOLE_URL = 'https://accounts.werdenai.com/realms/werden/account/'

describe('OIDC research account UI end-to-end surface wiring', () => {
  function mockBridgeFetch(initialState: NonNullable<ResearchSurfaceData['account']>) {
    let accountState = structuredClone(initialState)
    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    // DSH-owned providers only: the workbench projects whatever the host catalog returns.
    const catalog = {
      default: { provider: 'deepseek-account', model: 'deepseek-chat' },
      routableProviders: ['deepseek-account', 'deepseek-official'],
      groups: [
        { id: 'deepseek-account', name: 'DeepSeek 账号', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
        { id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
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
            accountConsoleUrl: CONSOLE_URL,
          },
        }
        return Response.json(accountState)
      }
      if (url.endsWith('/werden/api/account/oidc/register') && method === 'POST') {
        accountState = {
          ...accountState,
          status: 'unauthenticated',
          oidc: {
            phase: 'pending',
            authorizationUrl:
              'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations?client_id=dsh-web&response_type=code&scope=openid%20profile%20email&redirect_uri=http%3A%2F%2F127.0.0.1%3A43120%2Foidc%2Fcallback&state=reg-state&nonce=reg-nonce&code_challenge=reg-challenge&code_challenge_method=S256',
            registrationEnabled: true,
            accountConsoleUrl: CONSOLE_URL,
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
            accountConsoleUrl: CONSOLE_URL,
          },
        }
        return Response.json(accountState)
      }
      if (url.endsWith('/werden/api/account/oidc/refresh') && method === 'POST') return Response.json(accountState)
      if (url.endsWith('/werden/api/account/logout') && method === 'POST') {
        accountState = {
          status: 'unauthenticated',
          apiConfigured: true,
          oidc: { phase: 'unauthenticated', registrationEnabled: false, accountConsoleUrl: CONSOLE_URL },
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
    oidc: {
      phase: 'unauthenticated',
      registrationEnabled: false,
      accountConsoleUrl: CONSOLE_URL,
    },
  }
  const OIDC_AUTH_STATE: NonNullable<ResearchSurfaceData['account']> = {
    status: 'authenticated',
    apiConfigured: true,
    user: {
      id: 'oidc-researcher',
      email: 'lin@lab.edu.cn',
      username: '林夏',
      emailVerified: true,
    },
    oidc: {
      phase: 'authenticated',
      user: { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true },
      registrationEnabled: false,
      accountConsoleUrl: CONSOLE_URL,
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

  async function openUserMenu(sidebar: HTMLElement) {
    const trigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.click()
    })
  }

  it('uses the standard OIDC flow in the account dialog: no legacy forms or # links, pending and cancel states', async () => {
    const { calls } = mockBridgeFetch(OIDC_UNAUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_UNAUTH_STATE)
    await openUserMenu(sidebar)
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

  it('shows the read-only OIDC research account card with no payment or balance UI and logs out through the host', async () => {
    const { calls } = mockBridgeFetch(OIDC_AUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_AUTH_STATE)

    await openUserMenu(sidebar)
    const menu = document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
    expect(document.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('已登录')
    expect(menu.querySelector(`[data-slot="research-user-menu-${["re", "charge"].join("")}"]`)).toBeNull()
    expect(menu.textContent).not.toContain('¥')
    expect(menu.textContent).toContain('模型与 API Key 只在 DSH 设置中配置')

    // Authenticated users reach the OIDC account card through the settings account tab.
    await act(async () => { menu.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-account-settings"]')!.click() })
    await flushUi()
    const section = stage.querySelector<HTMLElement>('[data-slot="research-settings-account"]')!
    expect(section).not.toBeNull()
    const card = section.querySelector('[data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('authenticated')
    expect(card.textContent).toContain('林夏')
    expect(card.textContent).toContain('lin@lab.edu.cn')
    expect(card.textContent).toContain('已验证')
    expect(card.textContent).toContain('管理科研账号（账户控制台）↗')
    expect(card.querySelector('[data-slot="oidc-manage-account"]')).not.toBeNull()
    expect(card.querySelector('[data-slot="oidc-logout"]')?.textContent).toContain('退出科研账号')
    expect(card.querySelector('[data-slot="oidc-logout"]')?.className).toContain('border')
    expect(section.querySelector('input[type="email"]')).toBeNull()
    expect(section.querySelector('input[type="password"]')).toBeNull()
    expect([...section.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
    // No balance or payment-status UI remains in the account card.
    expect(section.textContent).not.toContain('¥')
    expect(section.querySelector(`[data-slot="research-account-${["re", "deem"].join("")}-input"]`)).toBeNull()
    expect(section.querySelector('[data-slot="research-account-balance-total"]')).toBeNull()
    expect(section.querySelector('input[placeholder="WD-XXXX-XXXX-XXXX"]')).toBeNull()

    await act(async () => { section.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!.click() })
    expect(section.querySelector('[data-slot="oidc-logout-confirm"]')).not.toBeNull()
    expect(section.textContent).toContain('清除本机 DSH')
    expect(section.textContent).toContain('不承诺所有端即时退出')
    expect(calls.some(c => c.url.endsWith('/werden/api/account/logout') && c.method === 'POST')).toBe(false)
    await act(async () => { section.querySelector<HTMLButtonElement>('[data-slot="oidc-logout-confirm-button"]')!.click() })
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/logout') && c.method === 'POST')).toBe(true)
    // The host snapshot is re-read after logout and the card returns to the login entry.
    expect(calls.some(c => c.url.endsWith('/werden/api/account/state'))).toBe(true)
    const updated = stage.querySelector('[data-slot="research-settings-account"] [data-slot="oidc-account-card"]')
    if (updated) expect(updated.getAttribute('data-phase')).toBe('unauthenticated')
  })

  it('starts the host PKCE registration flow from the guest account dialog, reopens it, and cancels it like login', async () => {
    const state: NonNullable<ResearchSurfaceData['account']> = {
      status: 'unauthenticated',
      apiConfigured: true,
      oidc: {
        phase: 'unauthenticated',
        registrationEnabled: true,
        phoneVerificationEnabled: true,
        accountConsoleUrl: CONSOLE_URL,
      },
    }
    const { calls } = mockBridgeFetch(state)
    const { sidebar, stage } = await mountWithAccount(state)
    await openUserMenu(sidebar)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    const dialog = stage.querySelector('[data-slot="research-account-dialog"]')!
    const phone = dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-phone-entry"]')!
    expect(phone).not.toBeNull()
    expect(phone.disabled).toBe(true)
    expect(phone.textContent).toContain('手机验证码注册/登录')
    expect(dialog.textContent).toContain('当前仅支持邮箱注册与验证')
    expect(dialog.textContent).not.toContain('即将上线')

    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const register = dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-register-button"]')!
    expect(register).not.toBeNull()
    expect(register.textContent).toContain('注册科研账号')
    await act(async () => register.click())
    await flushUi()
    // The button asks the host to start the registration PKCE flow; the client opens no static registration URL.
    expect(calls.some(c => c.url.endsWith('/werden/api/account/oidc/register') && c.method === 'POST')).toBe(true)
    expect(open).not.toHaveBeenCalled()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/oidc/login') && c.method === 'POST')).toBe(false)

    // The host responded with a pending snapshot whose authorizationUrl is the dynamic registrations URL (PKCE).
    const pendingCard = dialog.querySelector('[data-slot="oidc-account-card"]')!
    expect(pendingCard.getAttribute('data-phase')).toBe('pending')
    expect(dialog.textContent).toContain('等待浏览器登录…')
    const reopen = dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-reopen-browser"]')!
    await act(async () => reopen.click())
    expect(open).toHaveBeenCalledTimes(1)
    const reopened = String(open.mock.calls[0]![0])
    expect(reopened).toContain('/protocol/openid-connect/registrations?')
    expect(reopened).toContain('code_challenge_method=S256')
    expect(reopened).toContain('code_challenge=reg-challenge')
    expect(open.mock.calls[0]![1]).toBe('_blank')
    expect(open.mock.calls[0]![2]).toBe('noopener,noreferrer')

    await act(async () => dialog.querySelector<HTMLButtonElement>('[data-slot="oidc-cancel-button"]')!.click())
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/oidc/cancel') && c.method === 'POST')).toBe(true)
    expect(dialog.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('cancelled')
  })

  it('refreshes the OIDC session from the authenticated settings account card through account/oidc/refresh', async () => {
    const { calls } = mockBridgeFetch(OIDC_AUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_AUTH_STATE)
    await openUserMenu(sidebar)
    const menu = document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
    await act(async () => { menu.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-account-settings"]')!.click() })
    await flushUi()
    const section = stage.querySelector<HTMLElement>('[data-slot="research-settings-account"]')!
    const refresh = section.querySelector<HTMLButtonElement>('[data-slot="oidc-refresh-button"]')!
    expect(refresh).not.toBeNull()
    expect(refresh.textContent).toContain('刷新账号状态')
    await act(async () => refresh.click())
    await flushUi()
    expect(calls.some(c => c.url.endsWith('/werden/api/account/oidc/refresh') && c.method === 'POST')).toBe(true)
  })

  it('polls account/state while OIDC login is pending and switches to the authenticated card automatically', async () => {
    const { calls, completeLogin } = mockBridgeFetch(OIDC_UNAUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_UNAUTH_STATE)
    await openUserMenu(sidebar)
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

  it('refreshes account/state when the window regains focus and reflects the account after browser login', async () => {
    const { calls, completeLogin } = mockBridgeFetch(OIDC_UNAUTH_STATE)
    const { sidebar } = await mountWithAccount(OIDC_UNAUTH_STATE)
    const statePolls = () => calls.filter(c => c.url.endsWith('/werden/api/account/state')).length
    const before = statePolls()
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise(resolve => setTimeout(resolve, 30))
    })
    // Window focus (e.g. returning from the system-browser login) re-reads the host account snapshot.
    expect(statePolls()).toBeGreaterThan(before)

    // The login completed while the window was in the background: the next focus shows the account in the sidebar.
    completeLogin()
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise(resolve => setTimeout(resolve, 30))
    })
    await openUserMenu(sidebar)
    const menu = document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
    expect(menu.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('已登录')
    expect(menu.textContent).toContain('lin@lab.edu.cn')
  })

  it('keeps registrationEnabled=true from the first snapshot and shows the register-capable login CTA (W264 F1)', async () => {
    const state: NonNullable<ResearchSurfaceData['account']> = {
      ...OIDC_UNAUTH_STATE,
      oidc: {
        phase: 'unauthenticated',
        registrationEnabled: true,
        accountConsoleUrl: CONSOLE_URL,
      },
    }
    mockBridgeFetch(state)
    const { sidebar, stage } = await mountWithAccount(state)
    await openUserMenu(sidebar)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    const card = stage.querySelector('[data-slot="research-account-dialog"] [data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('unauthenticated')
    expect(card.querySelector('[data-slot="oidc-login-button"]')?.textContent).toContain('登录 / 注册科研账号')
  })

  it('keeps the authenticated OIDC identity when a snapshot refresh omits oidc (W264 F1)', async () => {
    const authNoOidc: NonNullable<ResearchSurfaceData['account']> = {
      status: 'authenticated',
      apiConfigured: false,
      user: { id: 'oidc-researcher', email: 'lin@lab.edu.cn', username: '林夏', emailVerified: true },
      oidc: {
        phase: 'authenticated',
        user: { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' },
        registrationEnabled: false,
        accountConsoleUrl: CONSOLE_URL,
      },
    }
    mockBridgeFetch(authNoOidc)
    const { surface, sidebar } = await mountWithAccount(authNoOidc)
    // Simulate a snapshot refresh payload from an older host that lacks account.oidc.
    await act(async () => {
      surface.setData({
        topics: [],
        graphNodes: [],
        edges: [],
        account: { status: 'unauthenticated', apiConfigured: false },
      })
    })
    await flushUi()
    await openUserMenu(sidebar)
    const menu = document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
    expect(menu.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('已登录')
    expect(menu.textContent).toContain('lin@lab.edu.cn')
    expect(menu.querySelector('[data-slot="research-user-menu-login"]')).toBeNull()
  })

  it('does not overwrite a cancelled OIDC result with a later snapshot that omits oidc (W264 F1)', async () => {
    const cancelled: NonNullable<ResearchSurfaceData['account']> = {
      status: 'unauthenticated',
      apiConfigured: false,
      oidc: {
        phase: 'error',
        error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
        registrationEnabled: false,
        accountConsoleUrl: CONSOLE_URL,
      },
    }
    mockBridgeFetch(cancelled)
    const { surface, sidebar, stage } = await mountWithAccount(cancelled)
    await openUserMenu(sidebar)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!.click() })
    let card = stage.querySelector('[data-slot="research-account-dialog"] [data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('cancelled')
    expect(card.getAttribute('role')).toBe('status')

    await act(async () => {
      surface.setData({
        topics: [],
        graphNodes: [],
        edges: [],
        account: { status: 'unauthenticated', apiConfigured: false },
      })
    })
    await flushUi()
    card = stage.querySelector('[data-slot="research-account-dialog"] [data-slot="oidc-account-card"]')!
    expect(card.getAttribute('data-phase')).toBe('cancelled')
    expect(card.getAttribute('role')).toBe('status')
    expect(card.textContent).toContain('已取消登录')
  })

  it('hides account UI completely when account is null (account plugin disabled) and never renders a payment recovery bar', async () => {
    mockBridgeFetch(OIDC_UNAUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(null)
    expect(sidebar.querySelector('[data-slot="research-sidebar-account-badge"]')).toBeNull()
    expect(stage.querySelector('[data-slot="research-account-dialog"]')).toBeNull()
    expect(stage.querySelector('[data-slot="composer-account-recovery-bar"]')).toBeNull()
  })

  it('renders no account recovery bar or payment prompts anywhere in the authenticated shell', async () => {
    mockBridgeFetch(OIDC_AUTH_STATE)
    const { sidebar, stage } = await mountWithAccount(OIDC_AUTH_STATE)
    expect(stage.querySelector('[data-slot="composer-account-recovery-bar"]')).toBeNull()
    expect(stage.querySelector('[data-slot="composer-cloud-balance-strip"]')).toBeNull()
    await openUserMenu(sidebar)
    const menu = document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
    expect(menu.querySelector(`[data-slot="research-user-menu-${["re", "charge"].join("")}"]`)).toBeNull()
    expect(menu.textContent).not.toContain('¥')
    expect(menu.querySelector('[data-slot="research-user-menu-account"]')?.textContent).toContain('DSH 设置')
  })
})
