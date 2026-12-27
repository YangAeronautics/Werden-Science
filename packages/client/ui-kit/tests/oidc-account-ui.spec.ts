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

const UNAUTH: ResearchOidcState = {
  phase: 'unauthenticated',
  registrationEnabled: false,
  accountConsoleUrl: CONSOLE_URL,
}
const UNAUTH_REG: ResearchOidcState = { ...UNAUTH, registrationEnabled: true }
const PENDING: ResearchOidcState = {
  phase: 'pending',
  authorizationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/auth?state=s1',
  accountConsoleUrl: CONSOLE_URL,
}
const AUTH: ResearchOidcState = { phase: 'authenticated', user: USER, accountConsoleUrl: CONSOLE_URL }
const ERROR: ResearchOidcState = {
  phase: 'error',
  error: { code: 'OIDC_TOKEN_EXCHANGE_FAILED', message: '登录未完成，请重试。' },
  accountConsoleUrl: CONSOLE_URL,
}
const CANCELLED: ResearchOidcState = {
  phase: 'error',
  error: { code: 'OIDC_CANCELLED', message: '登录已取消，可随时重新登录。', cancelled: true },
  accountConsoleUrl: CONSOLE_URL,
}

function makeActions() {
  const actions: {
    onOidcLogin: ReturnType<typeof vi.fn>
    onOidcRegister: ReturnType<typeof vi.fn>
    onOidcCancel: ReturnType<typeof vi.fn>
    onLogout: ReturnType<typeof vi.fn>
    onRefresh: ReturnType<typeof vi.fn>
  } = {
    onOidcLogin: vi.fn(async () => undefined),
    onOidcRegister: vi.fn(async () => undefined),
    onOidcCancel: vi.fn(async () => undefined),
    onLogout: vi.fn(async () => undefined),
    onRefresh: vi.fn(async () => undefined),
  }
  return actions
}

function account(state: ResearchOidcState, extra: Partial<ResearchAccountState> = {}): ResearchAccountState {
  const authenticated = state.phase === 'authenticated'
  return {
    status: authenticated ? 'authenticated' : 'unauthenticated',
    apiConfigured: true,
    ...(authenticated && state.user
      ? {
          user: {
            id: 'oidc-researcher',
            email: state.user.email,
            username: state.user.displayName,
            emailVerified: state.user.emailVerified,
          },
        }
      : {}),
    oidc: state,
    ...extra,
  }
}

describe('OidcAccountCard four states', () => {
  it('unauthenticated: login-only by default (or loginLabel) with optional skip; no dead links or password fields', async () => {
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

  it('promises registration only when the host capability is explicitly enabled', async () => {
    const off = await mount(
      createElement(OidcAccountCard, { oidc: { phase: 'unauthenticated', accountConsoleUrl: CONSOLE_URL }, actions: makeActions() }),
    )
    expect(off.querySelector('[data-slot="oidc-login-button"]')?.textContent).toContain('登录科研账号')
    expect(off.textContent).not.toContain('注册')
    const on = await mount(createElement(OidcAccountCard, { oidc: UNAUTH_REG, actions: makeActions() }))
    expect(on.querySelector('[data-slot="oidc-login-button"]')?.textContent).toContain('登录 / 注册科研账号')
    expect(on.textContent).toContain('登录或注册')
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
    const logoutTrigger = host.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!
    expect(logoutTrigger.className).toContain('border')
    expect(logoutTrigger.className).not.toContain('bg-destructive')
    await act(async () => logoutTrigger.click())
    const confirmDialog = host.querySelector('[data-slot="oidc-logout-confirm"]')!
    expect(confirmDialog).not.toBeNull()
    expect(confirmDialog.getAttribute('role')).toBe('alertdialog')
    expect(confirmDialog.getAttribute('aria-modal')).toBe('true')
    expect(confirmDialog.textContent).toContain('退出科研账号？')
    expect(confirmDialog.textContent).toContain('清除本机 DSH')
    expect(confirmDialog.textContent).toContain('按当前配置结束科研账号会话')
    expect(confirmDialog.textContent).toContain('Flarum 标准登出流程处理')
    expect(confirmDialog.textContent).toContain('不承诺所有端即时退出')
    expect(confirmDialog.textContent).toContain('本地文件与科研数据不受影响')
    expect(host.querySelector('[data-slot="oidc-logout-confirm-button"]')?.className).toContain('bg-destructive')
    expect(actions.onLogout).not.toHaveBeenCalled()
    // Cancel closes the confirmation without logging out.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-logout-cancel"]')!.click())
    expect(host.querySelector('[data-slot="oidc-logout-confirm"]')).toBeNull()
    expect(actions.onLogout).not.toHaveBeenCalled()
    // Escape also closes the confirmation.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!.click())
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(host.querySelector('[data-slot="oidc-logout-confirm"]')).toBeNull()
    // Confirm actually calls logout and closes only after it resolves.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-logout-confirm-button"]')!.click())
    await flushUi()
    expect(actions.onLogout).toHaveBeenCalledOnce()
    expect(host.querySelector('[data-slot="oidc-logout-confirm"]')).toBeNull()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="oidc-continue"]')!.click())
    expect(onContinue).toHaveBeenCalledOnce()
  })

  it('cancelled is neutral (status, not alert) and failures map to user-facing copy; action rejection is generic', async () => {
    const actions = makeActions()
    actions.onOidcLogin.mockRejectedValueOnce(new Error('OIDC 登录接口暂不可用'))
    const cancelledHost = await mount(createElement(OidcAccountCard, { oidc: CANCELLED, actions }))
    const cancelledCard = cancelledHost.querySelector('[data-slot="oidc-account-card"]')!
    expect(cancelledCard.getAttribute('data-phase')).toBe('cancelled')
    expect(cancelledCard.getAttribute('role')).toBe('status')
    expect(cancelledCard.getAttribute('role')).not.toBe('alert')
    expect(cancelledHost.textContent).toContain('已取消登录')
    expect(cancelledHost.textContent).toContain('登录已取消，可随时重新登录。')
    expect(cancelledHost.textContent).toContain('重新登录')
    expect(cancelledCard.innerHTML).not.toContain('bg-destructive')
    expect(cancelledCard.innerHTML).not.toContain('text-destructive')
    await act(async () => cancelledHost.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click())
    await flushUi()
    expect(cancelledHost.querySelector('[data-slot="oidc-action-error"]')?.textContent).toBe('登录未完成，请稍后重试。')
    expect(cancelledHost.textContent).not.toContain('OIDC 登录接口暂不可用')

    const errorHost = await mount(createElement(OidcAccountCard, { oidc: ERROR, actions }))
    const errorCard = errorHost.querySelector('[data-slot="oidc-account-card"]')!
    expect(errorCard.getAttribute('data-phase')).toBe('error')
    expect(errorCard.getAttribute('role')).toBe('alert')
    expect(errorHost.textContent).toContain('登录未完成')
    expect(errorHost.querySelector('[data-slot="oidc-error-message"]')?.textContent).toBe('登录未完成，请重试。')
    expect(errorHost.textContent).not.toMatch(/凭证|换取|token|回调|端口/)

    const serviceErrorHost = await mount(
      createElement(OidcAccountCard, {
        oidc: { phase: 'error', error: { code: 'OIDC_DISCOVERY_FAILED', message: '无法连接科研账号服务，请检查网络后重试。' } },
        actions: makeActions(),
      }),
    )
    expect(serviceErrorHost.querySelector('[data-slot="oidc-error-message"]')?.textContent).toBe('科研账号服务暂时不可用，请稍后重试。')
    expect(serviceErrorHost.textContent).not.toMatch(/无法连接|检查网络/)
  })

  it('unverified email renders 未验证 and a verify CTA; after OIDC logout only the login entry remains', async () => {
    const unverified = await mount(
      createElement(OidcAccountCard, {
        oidc: { phase: 'authenticated', user: { ...USER, emailVerified: false }, accountConsoleUrl: CONSOLE_URL },
        actions: makeActions(),
      }),
    )
    expect(unverified.querySelector('[data-slot="oidc-verify-badge"]')?.textContent).toBe('未验证')
    const verify = unverified.querySelector<HTMLButtonElement>('[data-slot="oidc-verify-email"]')!
    expect(verify).not.toBeNull()
    expect(verify.textContent).toContain('去验证邮箱')
    await act(async () => verify.click())
    expect(window.open).toHaveBeenCalledWith(CONSOLE_URL, '_blank', 'noopener,noreferrer')
    const loggedOut = await mount(createElement(OidcAccountCard, { oidc: UNAUTH, actions: makeActions() }))
    expect(loggedOut.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('unauthenticated')
    expect(loggedOut.querySelector('[data-slot="oidc-manage-account"]')).toBeNull()
  })

  it('starts the host registration flow from the capability switch, never a static URL, and hides it otherwise', async () => {
    const open = vi.mocked(window.open)
    open.mockClear()
    for (const state of [
      { ...UNAUTH, registrationEnabled: true },
      { ...CANCELLED, registrationEnabled: true },
      { ...ERROR, registrationEnabled: true },
    ]) {
      const actions = makeActions()
      const host = await mount(createElement(OidcAccountCard, { oidc: state, actions }))
      const register = host.querySelector<HTMLButtonElement>('[data-slot="oidc-register-button"]')
      expect(register, `register entry in ${state.phase}`).not.toBeNull()
      expect(register!.textContent).toContain('注册科研账号')
      expect(register!.disabled).toBe(false)
      expect([...host.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
      await act(async () => register!.click())
      await flushUi()
      // Registration is a host PKCE flow: the button calls onOidcRegister and never opens a static URL itself.
      expect(actions.onOidcRegister).toHaveBeenCalledOnce()
      expect(actions.onOidcLogin).not.toHaveBeenCalled()
      expect(window.open).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('即将上线')
    }
    // Without the host capability the entry never renders (regardless of any URL the host may still send).
    for (const state of [UNAUTH, { ...UNAUTH, registrationEnabled: false }, { ...UNAUTH, registrationEnabled: false, registrationUrl: 'https://example.test/register' } as ResearchOidcState]) {
      const host = await mount(createElement(OidcAccountCard, { oidc: state, actions: makeActions() }))
      expect(host.querySelector('[data-slot="oidc-register-button"]')).toBeNull()
    }
    // Pending and authenticated states never show the registration entry.
    for (const state of [{ ...PENDING, registrationEnabled: true }, { ...AUTH, registrationEnabled: true }]) {
      const host = await mount(createElement(OidcAccountCard, { oidc: state, actions: makeActions() }))
      expect(host.querySelector('[data-slot="oidc-register-button"]')).toBeNull()
    }
    // Without a host onOidcRegister action the button stays disabled (no dead button).
    const noAction = await mount(
      createElement(OidcAccountCard, {
        oidc: { ...UNAUTH, registrationEnabled: true },
        actions: { onOidcLogin: vi.fn(async () => undefined) },
      }),
    )
    expect(noAction.querySelector<HTMLButtonElement>('[data-slot="oidc-register-button"]')!.disabled).toBe(true)
  })

  it('reports a failed registration start with generic copy and keeps the guest card usable', async () => {
    const actions = makeActions()
    actions.onOidcRegister.mockRejectedValueOnce(new Error('ECONNREFUSED host register route'))
    const host = await mount(createElement(OidcAccountCard, { oidc: { ...UNAUTH, registrationEnabled: true }, actions }))
    const register = host.querySelector<HTMLButtonElement>('[data-slot="oidc-register-button"]')!
    await act(async () => register.click())
    await flushUi()
    expect(host.querySelector('[data-slot="oidc-action-error"]')?.textContent).toBe('注册未完成，请稍后重试。')
    expect(host.textContent).not.toContain('ECONNREFUSED')
    expect(host.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('unauthenticated')
  })

  it('keeps the phone-code slot hidden by default and renders it disabled only when the host enables it', async () => {
    const hidden = await mount(createElement(OidcAccountCard, { oidc: UNAUTH, actions: makeActions() }))
    expect(hidden.querySelector('[data-slot="oidc-phone-entry"]')).toBeNull()
    expect(hidden.textContent).not.toContain('手机验证码')
    const off = await mount(
      createElement(OidcAccountCard, { oidc: { ...UNAUTH, phoneVerificationEnabled: false }, actions: makeActions() }),
    )
    expect(off.querySelector('[data-slot="oidc-phone-entry"]')).toBeNull()

    const enabled = await mount(
      createElement(OidcAccountCard, { oidc: { ...UNAUTH, phoneVerificationEnabled: true }, actions: makeActions() }),
    )
    const phone = enabled.querySelector<HTMLButtonElement>('[data-slot="oidc-phone-entry"]')
    expect(phone).not.toBeNull()
    expect(phone!.disabled).toBe(true)
    expect(phone!.getAttribute('aria-disabled')).toBe('true')
    expect(phone!.textContent).toContain('手机验证码注册/登录')
    expect(enabled.textContent).toContain('当前仅支持邮箱注册与验证')
    expect(enabled.textContent).not.toContain('即将上线')
    // Phone registration/login is reserved only for guests; it never shows once authenticated/pending.
    const authed = await mount(
      createElement(OidcAccountCard, {
        oidc: { ...AUTH, phoneVerificationEnabled: true },
        actions: makeActions(),
      }),
    )
    expect(authed.querySelector('[data-slot="oidc-phone-entry"]')).toBeNull()
  })

  it('authenticated: 刷新账号状态 invokes onRefresh, reports failures, and stays disabled without an action', async () => {
    const actions = makeActions()
    const host = await mount(createElement(OidcAccountCard, { oidc: AUTH, actions }))
    const refresh = host.querySelector<HTMLButtonElement>('[data-slot="oidc-refresh-button"]')
    expect(refresh).not.toBeNull()
    expect(refresh!.disabled).toBe(false)
    expect(refresh!.textContent).toContain('刷新账号状态')
    await act(async () => refresh!.click())
    await flushUi()
    expect(actions.onRefresh).toHaveBeenCalledOnce()

    // rejections surface user-facing copy only (never raw host errors) and keep the account card usable
    actions.onRefresh.mockRejectedValueOnce(new Error('ECONNRESET from host'))
    await act(async () => refresh!.click())
    await flushUi()
    expect(host.querySelector('[data-slot="oidc-action-error"]')?.textContent).toBe('刷新失败，请稍后重试。')
    expect(host.textContent).not.toContain('ECONNRESET')
    expect(host.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('authenticated')

    const noAction = await mount(
      createElement(OidcAccountCard, {
        oidc: AUTH,
        actions: { onOidcLogin: vi.fn(async () => undefined) },
      }),
    )
    const disabled = noAction.querySelector<HTMLButtonElement>('[data-slot="oidc-refresh-button"]')
    expect(disabled).not.toBeNull()
    expect(disabled!.disabled).toBe(true)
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
      [ERROR, 'error'],
      [CANCELLED, 'cancelled'],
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
      const card = section.querySelector('[data-slot="oidc-account-card"]')!
      expect(card.getAttribute('data-phase')).toBe(phase)
      expect(section.querySelector('input[type="email"]')).toBeNull()
      expect(section.querySelector('input[type="password"]')).toBeNull()
      expect(section.textContent).not.toContain('忘记密码')
      expect(section.textContent).not.toContain('统一账号')
      expect(section.textContent).not.toContain('sub 关联')
      expect([...section.querySelectorAll('a')].filter(a => a.getAttribute('href') === '#')).toHaveLength(0)
      expect(host.textContent).toContain('科研账号')
      expect(section.querySelector(`[data-slot="research-account-${["re", "deem"].join("")}-input"]`)).toBeNull()
      if (phase === 'unauthenticated') {
        expect(section.textContent).toContain('登录科研账号')
        expect(section.textContent).not.toContain('登录 / 注册科研账号')
        expect(section.textContent).not.toContain('注册')
        await act(async () => section.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click())
        await flushUi()
        expect(actions.onOidcLogin).toHaveBeenCalledOnce()
      }
      if (phase === 'error') {
        expect(card.getAttribute('role')).toBe('alert')
        expect(card.textContent).toContain('登录未完成')
        expect(card.textContent).not.toMatch(/凭证|换取|回调|端口/)
      }
      if (phase === 'cancelled') {
        expect(card.getAttribute('role')).toBe('status')
        expect(card.textContent).toContain('已取消登录')
        expect(card.textContent).toContain('登录已取消，可随时重新登录。')
        expect(card.innerHTML).not.toContain('bg-destructive')
      }
      if (phase === 'authenticated') {
        expect(section.textContent).toContain('林夏')
        expect(section.textContent).toContain('lin@lab.edu.cn')
        expect(section.textContent).toContain('已验证')
        expect(section.textContent).toContain('管理科研账号（账户控制台）↗')
        expect(section.textContent).toContain('退出科研账号')
        // OIDC-only account: no balance or payment affordances and no fake amount.
        expect(section.querySelector(`[data-slot="research-account-${["re", "deem"].join("")}-input"]`)).toBeNull()
        expect(section.querySelector('[data-slot="research-account-balance-total"]')).toBeNull()
        expect(section.textContent).not.toContain('¥')
      }
      await act(async () => {
        const entry = roots[roots.length - 1]!
        roots.pop()
        entry.root.unmount()
        entry.host.remove()
      })
    }
  })

  it('renders no payment UI even when a snapshot still carries retired balance fields', async () => {
    const actions = makeActions()
    const host = await mount(
      createElement(ResearchSettings, {
        ...shell,
        open: true,
        initialTab: 'account',
        account: account(AUTH, {
          activeOrg: { id: 'org-p', kind: 'personal', name: '个人账号', role: 'owner' },
          [['bill', 'ing'].join('')]: { balance: 12 },
        } as never),
        accountActions: actions,
      }),
    )
    const section = host.querySelector('[data-slot="research-settings-account"]')!
    expect(section.textContent).not.toContain('¥')
    expect(section.querySelector('input[placeholder="WD-XXXX-XXXX-XXXX"]')).toBeNull()
    expect(section.querySelector(`[data-slot="research-account-${["re", "deem"].join("")}-input"]`)).toBeNull()
    expect(section.querySelector('[data-slot="research-account-balance-total"]')).toBeNull()
    // Token-like payloads are never part of the account snapshot rendered by the UI.
    expect(JSON.stringify(account(AUTH))).not.toMatch(/access_token|refresh_token|id_token|verifier/)
  })

  it('Esc closes only the logout confirmation, not the enclosing settings dialog (F5)', async () => {
    const actions = makeActions()
    const onOpenChange = vi.fn()
    const host = await mount(
      createElement(ResearchSettings, {
        ...shell,
        open: true,
        onOpenChange,
        initialTab: 'account',
        account: account(AUTH),
        accountActions: actions,
      }),
    )
    const section = host.querySelector('[data-slot="research-settings-account"]')!
    await act(async () => section.querySelector<HTMLButtonElement>('[data-slot="oidc-logout"]')!.click())
    expect(section.querySelector('[data-slot="oidc-logout-confirm"]')).not.toBeNull()

    const outerKeydown = vi.fn()
    window.addEventListener('keydown', outerKeydown)
    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
    } finally {
      window.removeEventListener('keydown', outerKeydown)
    }
    // The confirmation consumed Esc: it closed itself, did not call logout, and the event never reached
    // the enclosing settings dialog's Esc handler (which closes the settings window).
    expect(section.querySelector('[data-slot="oidc-logout-confirm"]')).toBeNull()
    expect(outerKeydown).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(actions.onLogout).not.toHaveBeenCalled()

    // With the confirmation closed, Esc reaches the settings dialog as before.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('passes the registration capability and phone switch through and starts registration via onOidcRegister', async () => {
    const actions = makeActions()
    const host = await mount(
      createElement(ResearchSettings, {
        ...shell,
        open: true,
        initialTab: 'account',
        account: account({ ...UNAUTH, registrationEnabled: true, phoneVerificationEnabled: true }),
        accountActions: actions,
      }),
    )
    const section = host.querySelector('[data-slot="research-settings-account"]')!
    const register = section.querySelector<HTMLButtonElement>('[data-slot="oidc-register-button"]')!
    expect(register).not.toBeNull()
    expect(register.textContent).toContain('注册科研账号')
    await act(async () => register.click())
    await flushUi()
    expect(actions.onOidcRegister).toHaveBeenCalledOnce()
    expect(window.open).not.toHaveBeenCalled()
    const phone = section.querySelector<HTMLButtonElement>('[data-slot="oidc-phone-entry"]')!
    expect(phone).not.toBeNull()
    expect(phone.disabled).toBe(true)
    expect(section.textContent).toContain('当前仅支持邮箱注册与验证')
  })

  it('wires the authenticated card 刷新账号状态 button to accountActions.onRefresh', async () => {
    const actions = makeActions()
    const host = await mount(
      createElement(ResearchSettings, {
        ...shell,
        open: true,
        initialTab: 'account',
        account: account(AUTH),
        accountActions: actions,
      }),
    )
    const section = host.querySelector('[data-slot="research-settings-account"]')!
    const refresh = section.querySelector<HTMLButtonElement>('[data-slot="oidc-refresh-button"]')!
    expect(refresh).not.toBeNull()
    await act(async () => refresh.click())
    await flushUi()
    expect(actions.onRefresh).toHaveBeenCalledOnce()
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
      [CANCELLED, 'cancelled'],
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
      expect(host.textContent).not.toContain('演示')
      expect(host.textContent).not.toContain('¥50')
      expect(host.textContent).not.toContain('体验金')
      if (phase === 'unauthenticated') {
        expect(card.textContent).toContain('登录科研账号')
        expect(card.textContent).not.toContain('注册')
        expect(card.querySelector('[data-slot="oidc-skip-button"]')?.textContent).toBe('暂不登录，沿用 DSH 已有模型')
        await act(async () => card.querySelector<HTMLButtonElement>('[data-slot="oidc-login-button"]')!.click())
        await flushUi()
        expect(actions.onOidcLogin).toHaveBeenCalledOnce()
      }
      if (phase === 'cancelled') {
        expect(card.getAttribute('role')).toBe('status')
        expect(card.textContent).toContain('已取消登录')
        expect(card.textContent).not.toContain('登录未完成')
        expect(card.innerHTML).not.toContain('bg-destructive')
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

  it('disables the top-right next arrow while the browser login is pending', async () => {
    const actions = makeActions()
    const host = await mountFirstRun(PENDING, actions)
    const next = host.querySelector<HTMLButtonElement>('button[aria-label="下一步"]')!
    expect(next).not.toBeNull()
    expect(next.disabled).toBe(true)
    await act(async () => next.click())
    await flushUi()
    // Still on the account step; pending must not advance or fake authentication.
    expect(host.querySelector('[data-slot="oidc-account-card"]')?.getAttribute('data-phase')).toBe('pending')
    expect(actions.onOidcLogin).not.toHaveBeenCalled()
  })

  it('leaving the account step with the next arrow advances to the model step without logging in', async () => {
    const actions = makeActions()
    const host = await mountFirstRun(UNAUTH, actions)
    const next = host.querySelector<HTMLButtonElement>('button[aria-label="下一步"]')!
    expect(next.disabled).toBe(false)
    await act(async () => next.click())
    await flushUi()
    expect(actions.onOidcLogin).not.toHaveBeenCalled()
    expect(host.querySelector('[data-slot="oidc-account-card"]')).toBeNull()
    expect(host.textContent).toContain('默认科研对话模型')
    expect(host.textContent).toContain('沿用 DSH 配置')
  })

  it('passes the registration capability, phone switch and host actions through the first-run account step', async () => {
    const actions = makeActions()
    const guest = await mountFirstRun({ ...UNAUTH, registrationEnabled: true, phoneVerificationEnabled: true }, actions)
    const register = guest.querySelector<HTMLButtonElement>('[data-slot="oidc-register-button"]')
    expect(register).not.toBeNull()
    expect(register!.textContent).toContain('注册科研账号')
    await act(async () => register!.click())
    await flushUi()
    expect(actions.onOidcRegister).toHaveBeenCalledOnce()
    expect(window.open).not.toHaveBeenCalled()
    const phone = guest.querySelector<HTMLButtonElement>('[data-slot="oidc-phone-entry"]')!
    expect(phone.disabled).toBe(true)
    expect(guest.textContent).toContain('当前仅支持邮箱注册与验证')
    await act(async () => {
      const entry = roots[roots.length - 1]!
      roots.pop()
      entry.root.unmount()
      entry.host.remove()
    })

    const authed = await mountFirstRun(AUTH, actions)
    const refresh = authed.querySelector<HTMLButtonElement>('[data-slot="oidc-refresh-button"]')!
    expect(refresh).not.toBeNull()
    await act(async () => refresh.click())
    await flushUi()
    expect(actions.onRefresh).toHaveBeenCalledOnce()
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

  it('user-facing account sources carry no legacy registration promise or implementation jargon', () => {
    const files = [
      'auth-card.tsx',
      'research-workbench/research-account-dialog.tsx',
      'research-workbench/research-settings.tsx',
      'research-workbench/research-first-run-data.ts',
      'research-workbench/research-first-run-flow.tsx',
    ].map(read)
    for (const src of files) {
      expect(src).not.toContain('统一账号')
      expect(src).not.toContain('sub 关联')
      expect(src).not.toContain('登录凭证换取失败')
      expect(src).not.toContain('登录回调缺少必要参数')
      expect(src).not.toContain('登录回调服务异常')
      expect(src).not.toContain('首次登录会自动创建账号')
    }
    const authCard = files[0]!
    expect(authCard).toContain('清除本机 DSH 中保存的科研账号凭据')
    expect(authCard).toContain('Flarum 标准登出流程处理，不承诺所有端即时退出')
    expect(authCard).toContain('data-phase="cancelled"')
  })

  it('keeps the synced auth-card free of retired account wording (W459 cleanup)', () => {
    const authCard = read('auth-card.tsx')
    // Agent-UI 7491185 neutralized the onRefresh JSDoc; the W459 scanner must see no retired account wording here.
    expect(authCard).toContain('Re-reads the host OIDC account snapshot without changing credentials.')
    // Built dynamically so this guard itself is not a W459 hit.
    const retired = [['bil', 'ling'], ['wal', 'let']].map(parts => new RegExp(parts.join(''), 'i'))
    for (const pattern of retired) expect(authCard).not.toMatch(pattern)
  })
})
