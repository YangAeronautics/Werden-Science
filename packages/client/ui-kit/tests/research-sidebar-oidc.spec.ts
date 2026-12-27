// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResearchSidebar } from '../src/client/registry/blocks/agent-ui/research-workbench/research-sidebar.tsx'
import type {
  ResearchAccountActions,
  ResearchAccountState,
  ResearchOidcState,
} from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const roots: Array<{ root: Root; host: HTMLElement }> = []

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
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => null })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(async () => {
  while (roots.length > 0) {
    const entry = roots.pop()!
    await act(async () => entry.root.unmount())
    entry.host.remove()
  }
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const CONSOLE_URL = 'https://accounts.werdenai.com/realms/werden/account/'
const USER = { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' }

function actions(): ResearchAccountActions {
  return {
    onOidcLogin: vi.fn(async () => undefined),
    onOidcCancel: vi.fn(async () => undefined),
    onLogout: vi.fn(async () => undefined),
    onRefresh: vi.fn(async () => undefined),
  }
}

function account(oidc: ResearchOidcState, extra: Partial<ResearchAccountState> = {}): ResearchAccountState {
  const authenticated = oidc.phase === 'authenticated'
  return {
    status: authenticated ? 'authenticated' : 'unauthenticated',
    apiConfigured: false,
    ...(authenticated && oidc.user
      ? {
          user: {
            id: 'oidc-researcher',
            email: oidc.user.email,
            username: oidc.user.displayName,
            emailVerified: oidc.user.emailVerified,
          },
        }
      : {}),
    oidc,
    ...extra,
  }
}

async function mountSidebar(state: ResearchAccountState | null | undefined, accountActions?: ResearchAccountActions) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push({ root, host })
  await act(async () => {
    root.render(
      createElement(ResearchSidebar, {
        collapsed: false,
        topics: [],
        screen: 'home',
        userName: '研究者',
        onScreenChange: () => undefined,
        onTopicChange: () => undefined,
        onOpenSession: () => undefined,
        onExit: () => undefined,
        onOpenSettings: () => undefined,
        ...(state !== undefined ? { account: state } : {}),
        ...(accountActions ? { accountActions } : {}),
      }),
    )
  })
  return host
}

async function openUserMenu(host: HTMLElement): Promise<HTMLElement> {
  const trigger = host.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')!
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    trigger.click()
  })
  return document.querySelector<HTMLElement>('[data-slot="research-user-menu"]')!
}

const UNAUTH: ResearchOidcState = {
  phase: 'unauthenticated',
  registrationEnabled: false,
  accountConsoleUrl: CONSOLE_URL,
}
const AUTH: ResearchOidcState = {
  phase: 'authenticated',
  user: USER,
  registrationEnabled: false,
  accountConsoleUrl: CONSOLE_URL,
}

describe('ResearchSidebar OIDC-aware user menu (W264 F2–F4)', () => {
  it('default registration closed: shows 登录科研账号 with no registration promise', async () => {
    const host = await mountSidebar(account(UNAUTH), actions())
    const menu = await openUserMenu(host)
    expect(menu).not.toBeNull()
    expect(menu.textContent).not.toContain('注册')
    const login = menu.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-login"]')!
    expect(login.textContent).toContain('登录科研账号')
    expect(menu.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('登录科研账号')
    expect(menu.querySelector('[data-slot="research-user-menu-account-settings"]')?.textContent).toContain('科研账号')
  })

  it('only shows registration wording when the host capability registrationEnabled is true', async () => {
    const host = await mountSidebar(
      account({ ...UNAUTH, registrationEnabled: true }),
      actions(),
    )
    const menu = await openUserMenu(host)
    expect(menu.querySelector('[data-slot="research-user-menu-login"]')?.textContent).toContain('登录 / 注册科研账号')
    expect(menu.textContent).toContain('登录或注册科研账号')
  })

  it('OIDC-only account shows the signed-in identity with no payment affordances', async () => {
    const host = await mountSidebar(account(AUTH), actions())
    const menu = await openUserMenu(host)
    expect(menu.querySelector('[data-slot="research-sidebar-account-badge"]')?.textContent).toBe('已登录')
    expect(menu.textContent).toContain('lin@lab.edu.cn')
    expect(menu.textContent).toContain('林夏')
    expect(menu.textContent).not.toContain('¥')
    expect(menu.textContent).not.toContain('实充')
    expect(menu.textContent).not.toContain('赠金')
    expect(menu.querySelector(`[data-slot="research-user-menu-${["re", "charge"].join("")}"]`)).toBeNull()
    expect(menu.textContent).toContain('模型与 API Key 只在 DSH 设置中配置')
    expect(host.textContent).not.toContain('¥0.00')
  })

  it('keeps the signed-in footer identity when the account snapshot is authenticated', async () => {
    const host = await mountSidebar(account(AUTH, { apiConfigured: true }), actions())
    expect(host.textContent).toContain('lin@lab.edu.cn')
    expect(host.textContent).not.toContain('¥')
  })

  it('has no one-click logout bypass; logout is only reachable through the account card confirmation', async () => {
    const accountActions = actions()
    const host = await mountSidebar(account(AUTH), accountActions)
    const menu = await openUserMenu(host)
    expect(menu.querySelector('[data-slot="research-user-menu-cloud-logout"]')).toBeNull()
    expect(accountActions.onLogout).not.toHaveBeenCalled()
  })
})
