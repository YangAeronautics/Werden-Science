// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OidcAccountCard } from '../src/client/registry/blocks/agent-ui/auth-card.tsx'
import { ResearchSettings } from '../src/client/registry/blocks/agent-ui/research-workbench/research-settings.tsx'
import { ResearchFirstRunModal } from '../src/client/registry/blocks/agent-ui/research-workbench/research-first-run-flow.tsx'
import type {
  ResearchAccountActions,
  ResearchAccountState,
  ResearchFirstRun,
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
  vi.spyOn(window, 'open').mockImplementation(() => null)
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

async function mount(node: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push({ root, host })
  await act(async () => {
    root.render(node)
  })
  return host
}

async function flushUi(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 25))
  })
}

const CONSOLE_URL = 'https://accounts.werdenai.com/realms/werden/account/'
const USER = { displayName: '林夏', email: 'lin@lab.edu.cn', emailVerified: true, username: 'linxia' }

const UNAUTH: ResearchOidcState = { phase: 'unauthenticated', accountConsoleUrl: CONSOLE_URL }
const PENDING: ResearchOidcState = {
  phase: 'pending',
  authorizationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/auth?state=s1',
  accountConsoleUrl: CONSOLE_URL,
}
const AUTH: ResearchOidcState = { phase: 'authenticated', user: USER, accountConsoleUrl: CONSOLE_URL }
const ERROR: ResearchOidcState = {
  phase: 'error',
  error: { code: 'OIDC_TOKEN_EXCHANGE_FAILED', message: '登录凭证换取失败，请重新登录。' },
  accountConsoleUrl: CONSOLE_URL,
}
const CANCELLED: ResearchOidcState = {
  phase: 'error',
  error: { code: 'OIDC_CANCELLED', message: '已取消登录。', cancelled: true },
  accountConsoleUrl: CONSOLE_URL,
}

function makeActions() {
  const actions: {
    onOidcLogin: ReturnType<typeof vi.fn>
    onOidcCancel: ReturnType<typeof vi.fn>
    onLogout: ReturnType<typeof vi.fn>
  } = {
    onOidcLogin: vi.fn(async () => undefined),
    onOidcCancel: vi.fn(async () => undefined),
    onLogout: vi.fn(async () => undefined),
  }
  return actions
}

function account(state: ResearchOidcState, extra: Partial<ResearchAccountState> = {}): ResearchAccountState {
  const authenticated = state.phase === 'authenticated'
  return {
    status: authenticated ? 'authenticated' : 'unauthenticated',
    apiConfigured: true,
    providerId: 'werden-cloud',
    ...(authenticated && state.user
      ? {
          user: {
            id: 'oidc-researcher',
            email: state.user.email,
            username: state.user.displayName,
            accountTier: 'regular' as const,
            emailVerified: state.user.emailVerified,
          },
        }
      : {}),
    oidc: state,
    ...extra,
  }
}

describe('OidcAccountCard four states', () => {
  it('unauthenticated: 登录 / 注册科研账号 (or loginLabel) and optional skip; no dead links or password fields', async () => {
    const actions = makeActions()
    const onSkip = vi.fn()
    const host = await mount(
      createElement(OidcAccountCard, {
        oidc: UNAUTH,
        actions,
        loginLabel: '登录科研账号',
        onSkip,
        onContinue: undefined,
      }),
    )
    expect(host.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('unauthenticated')
    const login = host.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!
    expect(login.textContent).toContain('登录科研账号')
    expect(host.querySelector('input[type="password"]')).toBeNull()
    expect(host.querySelector('input[type="email"]')).toBeNull()
    expect([...host.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
    expect(host.textContent).not.toContain('忘记密码')
    await act(async () => login.click())
    await flushUi()
    expect(actions.onOidcLogin).toHaveBeenCalledOnce()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-skip-button"]')!.click())
    expect(onSkip).toHaveBeenCalledOnce()
  })

  it('pending: waiting copy, reopen browser uses authorizationUrl, cancel calls the host action', async () => {
    const actions = makeActions()
    const host = await mount(createElement(OidcAccountCard, { oidc: PENDING, actions }))
    expect(host.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('pending')
    expect(host.textContent).toContain('等待浏览器登录…')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-reopen-browser"]')!.click())
    expect(window.open).toHaveBeenCalledWith(PENDING.authorizationUrl, '_blank', 'noopener,noreferrer')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-cancel-button"]')!.click())
    await flushUi()
    expect(actions.onOidcCancel).toHaveBeenCalledOnce()
    expect(actions.onOidcLogin).not.toHaveBeenCalled()
  })

  it('authenticated: read-only summary, verification badge, console and logout; never shows the login form', async () => {
    const actions = makeActions()
    const onContinue = vi.fn()
    const host = await mount(
      createElement(OidcAccountCard, { oidc: AUTH, actions, onContinue, continueLabel: '继续设置' }),
    )
    expect(host.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('authenticated')
    expect(host.textContent).toContain('林夏')
    expect(host.textContent).toContain('lin@lab.edu.cn')
    expect(host.querySelector('[data-slot="oidc-verify-badge"]')?.textContent).toBe('已验证')
    expect(host.querySelector('[data-slot="oidc-login-button"]')).toBeNull()
    expect(host.querySelector('input')).toBeNull()
    expect(host.textContent).toContain('管理科研账号（账户控制台）↗')
    expect(host.querySelector('[data-slot="oidc-logout"]')?.textContent).toContain('退出科研账号')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-manage-account"]')!.click())
    expect(window.open).toHaveBeenCalledWith(CONSOLE_URL, '_blank', 'noopener,noreferrer')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!.click())
    await flushUi()
    expect(actions.onLogout).toHaveBeenCalledOnce()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-continue"]')!.click())
    expect(onContinue).toHaveBeenCalledOnce()
  })

  it('error: cancelled and failure states show distinct copy and a retry button; action rejection is surfaced locally', async () => {
    const actions = makeActions()
    actions.onOidcLogin.mockRejectedValueOnce(new Error('OIDC 登录接口暂不可用'))
    const cancelledHost = await mount(createElement(OidcAccountCard, { oidc: CANCELLED, actions }))
    expect(cancelledHost.querySelector('[data-phase]')?.getAttribute('data-phase')).toBe('error')
    expect(cancelledHost.textContent).toContain('已取消登录')
    expect(cancelledHost.textContent).toContain('重新登录')
    await act(async () => cancelledHost.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click())
    await flushUi()
    expect(cancelledHost.querySelector('[data-slot="oidc-error-message"]')?.textContent).toContain('OIDC 登录接口暂不可用')

    const errorHost = await mount(createElement(OidcAccountCard, { oidc: ERROR, actions }))
    expect(errorHost.textContent).toContain('登录未完成')
    expect(errorHost.textContent).toContain('登录凭证换取失败，请重新登录。')
  })

  it('unverified email renders 未验证; after OIDC logout only the login entry remains', async () => {
    const unverified = await mount(
      createElement(OidcAccountCard, {
        oidc: { phase: 'authenticated', user: { ...USER, emailVerified: false }, accountConsoleUrl: CONSOLE_URL },
      }),
    )
    expect(unverified.querySelector('[data-slot="oidc-verify-badge"]')?.textContent).toBe('未验证')
    const loggedOut = await mount(createElement(OidcAccountCard, { oidc: UNAUTH, actions: makeActions() }))
    expect(loggedOut.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('unauthenticated')
    expect(loggedOut.querySelector('[data-slot="oidc-manage-account"]')).toBeNull()
  })
})

describe('ResearchSettings account tab (OIDC)', () => {
  const shell = {
    skin: 'studio' as const,
    colorMode: 'light' as const,
    density: 'default' as const,
    onSkinChange: () => undefined,
    onColorModeChange: () => undefined,
    onDensityChange: () => undefined,
  }

  it('renders all four OIDC states and no self-built login/register/password form', async () => {
    for (const [state, phase] of [
      [UNAUTH, 'unauthenticated'],
      [PENDING, 'pending'],
      [AUTH, 'authenticated'],
      [CANCELLED, 'error'],
    ] as const) {
      const actions = makeActions()
      const host = await mount(
        createElement(ResearchSettings, {
          ...shell,
          open: true,
          initialTab: 'account',
          account: account(state),
          accountActions: actions,
        }),
      )
      const section = host.querySelector('[data-slot="research-settings-account"]')!
      expect(section.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe(phase)
      expect(section.querySelector('input[type="email"]')).toBeNull()
      expect(section.querySelector('input[type="password"]')).toBeNull()
      expect(section.textContent).not.toContain('忘记密码')
      expect(section.textContent).not.toContain('登录 / 注册\n')
      expect([...section.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
      if (phase === 'unauthenticated') {
        expect(section.textContent).toContain('登录 / 注册科研账号')
        await act(async () => section.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click())
        await flushUi()
        expect(actions.onOidcLogin).toHaveBeenCalledOnce()
      }
      if (phase === 'authenticated') {
        expect(section.textContent).toContain('林夏')
        expect(section.textContent).toContain('lin@lab.edu.cn')
        expect(section.textContent).toContain('已验证')
        expect(section.textContent).toContain('管理科研账号（账户控制台）↗')
        expect(section.textContent).toContain('退出科研账号')
        // No cloud wallet is attached in this fixture: keep wallet/redeem absent instead of faking balances.
        expect(section.textContent).toContain('云钱包与充值')
        expect(section.querySelector('[data-slot="research-account-redeem-input"]')).toBeNull()
        expect(section.textContent).not.toContain('¥0.00')
      }
      await act(async () => {
        const entry = roots[roots.length - 1]!
        roots.pop()
        entry.root.unmount()
        entry.host.remove()
      })
    }
  })

  it('keeps wallet balance, redeem and payment status available when the host provides wallet data', async () => {
    const actions = makeActions()
    const host = await mount(
      createElement(ResearchSettings, {
        ...shell,
        open: true,
        initialTab: 'account',
        account: account(AUTH, {
          activeOrg: { id: 'org-p', kind: 'personal', name: '个人钱包', role: 'owner' },
          orgs: [{ id: 'org-p', kind: 'personal', name: '个人钱包', role: 'owner' }],
          wallet: { promoMicroCny: 0, planMicroCny: 0, cashMicroCny: 12_000_000, totalMicroCny: 12_000_000, invoiceableMicroCny: 12_000_000 },
          paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
        }),
        accountActions: actions,
      }),
    )
    const section = host.querySelector('[data-slot="research-settings-account"]')!
    expect(section.textContent).toContain('¥12.00')
    expect(section.querySelector('input[placeholder="WD-XXXX-XXXX-XXXX"]')).not.toBeNull()
    expect(section.textContent).toContain('办理中')
    expect(section.textContent).not.toContain('体验金')
    // Token-like payloads are never part of the account snapshot rendered by the UI.
    expect(JSON.stringify(account(AUTH))).not.toMatch(/access_token|refresh_token|id_token|verifier/)
  })
})

describe('ResearchFirstRunModal account step (OIDC)', () => {
  const setup: ResearchFirstRun = {
    model: {
      state: 'available',
      options: [{ id: 'deepseek-chat', label: 'DeepSeek' }],
      current: 'deepseek-chat',
      onSave: async () => undefined,
    },
    settings: [],
    onDraft: async () => undefined,
    onConfirm: async () => undefined,
    onSkipProfile: async () => ({}),
    onFinish: async () => undefined,
  }

  async function mountFirstRun(oidcState: ResearchOidcState, actions: ResearchAccountActions) {
    return mount(
      createElement(ResearchFirstRunModal, {
        setup,
        initialStage: 'setup',
        account: account(oidcState),
        accountActions: actions,
        onStageChange: () => undefined,
      }),
    )
  }

  it('renders OIDC four states with 登录科研账号 + 暂不登录，沿用 DSH 已有模型, without legacy forms, fake login, ¥50 or # links', async () => {
    for (const [state, phase] of [
      [UNAUTH, 'unauthenticated'],
      [PENDING, 'pending'],
      [AUTH, 'authenticated'],
      [ERROR, 'error'],
    ] as const) {
      const actions = makeActions()
      const host = await mountFirstRun(state, actions)
      const card = host.querySelector('[data-slot="oidc-account-card"]')!
      expect(card.getAttribute('data-phase')).toBe(phase)
      expect(host.querySelector('input[type="email"]')).toBeNull()
      expect(host.querySelector('input[type="password"]')).toBeNull()
      expect(host.querySelector('input[name="name"]')).toBeNull()
      expect(host.querySelector('input[name="confirmPassword"]')).toBeNull()
      expect([...host.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
      expect(host.textContent).not.toContain('忘记密码')
      expect(host.textContent).not.toContain('创建 Werden 云账号')
      expect(host.textContent).not.toContain('演示')
      expect(host.textContent).not.toContain('¥50')
      expect(host.textContent).not.toContain('体验金')
      if (phase === 'unauthenticated') {
        expect(card.textContent).toContain('登录科研账号')
        expect(card.querySelector('[data-slot="oidc-skip-button"]')?.textContent).toBe('暂不登录，沿用 DSH 已有模型')
        await act(async () => card.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click())
        await flushUi()
        expect(actions.onOidcLogin).toHaveBeenCalledOnce()
      }
      if (phase === 'authenticated') {
        expect(card.textContent).toContain('林夏')
        expect(card.textContent).toContain('lin@lab.edu.cn')
        expect(card.textContent).toContain('已验证')
        expect(card.querySelector('[data-slot="oidc-continue"]')?.textContent).toContain('继续设置')
      }
      await act(async () => {
        const entry = roots[roots.length - 1]!
        roots.pop()
        entry.root.unmount()
        entry.host.remove()
      })
    }
  })

  it('skip moves the first-run flow to the model step without claiming a fake sign-in', async () => {
    const actions = makeActions()
    const host = await mountFirstRun(UNAUTH, actions)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-skip-button"]')!.click())
    await flushUi()
    expect(actions.onOidcLogin).not.toHaveBeenCalled()
    expect(host.querySelector('[data-slot="oidc-account-card"]')).toBeNull()
    expect(host.textContent).toContain('默认科研对话模型')
    expect(host.textContent).toContain('沿用 DSH 配置')
  })
})

describe('account UI source invariants (synced Agent-UI files)', () => {
  const read = (rel: string) =>
    readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui', rel), 'utf8')

  it('first-run flow no longer imports AuthCard or contains demo login, localSignedIn, ¥50 fallback', () => {
    const src = read('research-workbench/research-first-run-flow.tsx')
    expect(src).toContain('OidcAccountCard')
    expect(src).not.toMatch(/\bAuthCard\b/)
    expect(src).not.toContain('localSignedIn')
    expect(src).not.toContain('localAccountName')
    expect(src).not.toContain('handleAccountSubmit')
    expect(src).not.toContain('50_000_000')
    expect(src).not.toContain('onRegister')
    expect(src).not.toMatch(/\bonLogin\b/)
    expect(src).not.toContain('已登录云账号，对话模型已解锁')
    expect(src).not.toContain('authNotice')
    expect(src).not.toContain('authMode')
  })

  it('account dialog and settings contain no self-built password/email fields; auth-card defaults no longer point to #', () => {
    const dialog = read('research-workbench/research-account-dialog.tsx')
    const settings = read('research-workbench/research-settings.tsx')
    const authCard = read('auth-card.tsx')
    expect(dialog).not.toContain('type="password"')
    expect(dialog).not.toContain('type="email"')
    expect(dialog).not.toContain('onRegister')
    expect(dialog).not.toContain('handleAuthSubmit')
    expect(settings).not.toContain('type="password"')
    expect(settings).not.toContain('type="email"')
    expect(authCard).not.toContain('forgotHref = "#"')
    expect(authCard).not.toContain('switchHref = "#"')
    expect(authCard).not.toContain('href="#"')
  })
})
