import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { afterEach, describe, expect, it } from 'vitest'
import { AccountCredentialStore, ACCOUNT_OIDC_KEY } from '../src/credentials.ts'
import { DEFAULT_ACCOUNT_CONFIG, resolveAccountConfig } from '../src/config.ts'
import {
  OidcAccountClient,
  OpenIdClientLibrary,
  type OidcAuthorizationExchange,
  type OidcClientConfig,
  type OidcClientLibrary,
  type OidcTokenResponse,
} from '../src/oidc.ts'
import { WerdenAccountService } from '../src/service.ts'
import { reserveFetchSafePort } from '../../../../scripts/test-support/fetch-safe-ports.ts'

function createInMemoryProvider(): { provider: CredentialProvider; store: Map<string, CredentialRecord> } {
  const store = new Map<string, CredentialRecord>()
  const provider = {
    resolve: async () => undefined,
    readRecord: async (key: string) => store.get(key),
    modifyRecord: async (key: string, mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>) => {
      const current = store.get(key)
      const updated = await mutate(current)
      if (updated === undefined) return current
      store.set(key, updated)
      return updated
    },
    deleteRecord: async (key: string) => {
      store.delete(key)
    },
  } as unknown as CredentialProvider
  return { provider, store }
}

// Reserve a fetch-safe port through the shared helper; Node's fetch rejects WHATWG "bad ports"
// (e.g. 6665-6669, 6679) and the OS ephemeral pool can occasionally hand one out.

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await predicate()) return
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

function stateFrom(url: string | null | undefined): string {
  if (!url) throw new Error('authorizationUrl missing')
  const state = new URL(url).searchParams.get('state')
  if (!state) throw new Error('state missing from authorizationUrl')
  return state
}

type ExchangeBehavior = 'ok' | 'throw'
type StartBehavior = 'ok' | 'throw'

class FakeOidcLibrary implements OidcClientLibrary {
  startCalls = 0
  exchangeCalls: OidcAuthorizationExchange[] = []
  refreshCalls: string[] = []
  revoked: string[] = []
  endSessionCalls: { idToken?: string }[] = []
  lastRedirectUri = ''
  lastScope = ''
  registrationCalls = 0
  lastRegistrationEndpoint = ''
  startBehavior: StartBehavior = 'ok'
  exchangeBehavior: ExchangeBehavior = 'ok'
  refreshGate: (() => Promise<void>) | undefined
  refreshBehavior: 'ok' | 'throw' = 'ok'
  claims: Record<string, unknown> = {
    sub: 'sub-123',
    email: 'researcher@uni.edu.cn',
    email_verified: true,
    name: '林夏',
    preferred_username: 'linxia',
  }
  private tokenCounter = 0

  private nextTokens(): OidcTokenResponse {
    this.tokenCounter += 1
    const n = this.tokenCounter
    return {
      accessToken: `access-token-${n}`,
      refreshToken: `refresh-token-${n}`,
      idToken: `id-token-${n}`,
      expiresInSeconds: 300,
      claims: this.claims,
    }
  }

  async startAuthorization(input: { redirectUri: string; scope: string }) {
    this.startCalls += 1
    this.lastRedirectUri = input.redirectUri
    this.lastScope = input.scope
    if (this.startBehavior === 'throw') throw new Error('discovery unavailable')
    const state = `state-${this.startCalls}`
    return {
      url: `https://idp.example/realms/werden/protocol/openid-connect/auth?response_type=code&client_id=dsh-web&redirect_uri=${encodeURIComponent(input.redirectUri)}&scope=${encodeURIComponent(input.scope)}&state=${state}&nonce=nonce-${this.startCalls}&code_challenge=challenge-${this.startCalls}&code_challenge_method=S256`,
      state,
      nonce: `nonce-${this.startCalls}`,
      codeVerifier: `verifier-${this.startCalls}`,
    }
  }

  async startRegistration(input: { redirectUri: string; scope: string; endpoint: string }) {
    this.registrationCalls += 1
    this.lastRedirectUri = input.redirectUri
    this.lastScope = input.scope
    this.lastRegistrationEndpoint = input.endpoint
    if (this.startBehavior === 'throw') throw new Error('registration endpoint unavailable')
    const state = `reg-state-${this.registrationCalls}`
    const nonce = `reg-nonce-${this.registrationCalls}`
    await Promise.resolve()
    const url = `${input.endpoint}?client_id=dsh-web&response_type=code&scope=${encodeURIComponent(input.scope)}&redirect_uri=${encodeURIComponent(input.redirectUri)}&state=${state}&nonce=${nonce}&code_challenge=reg-challenge-${this.registrationCalls}&code_challenge_method=S256`
    return { url, state, nonce, codeVerifier: `reg-verifier-${this.registrationCalls}` }
  }

  async exchangeAuthorizationCode(input: OidcAuthorizationExchange): Promise<OidcTokenResponse> {
    this.exchangeCalls.push(input)
    if (this.exchangeBehavior === 'throw') throw new Error('invalid_grant')
    return this.nextTokens()
  }

  async refreshAccessToken(refreshToken: string): Promise<OidcTokenResponse> {
    this.refreshCalls.push(refreshToken)
    if (this.refreshGate) await this.refreshGate()
    if (this.refreshBehavior === 'throw') throw new Error('invalid_grant')
    const tokens = this.nextTokens()
    return { ...tokens, claims: { ...this.claims, name: '林夏（已刷新）' } }
  }

  async buildEndSessionUrl(input: { idToken?: string }): Promise<string | undefined> {
    this.endSessionCalls.push(input)
    return `https://idp.example/realms/werden/protocol/openid-connect/logout?client_id=dsh-web${input.idToken ? `&id_token_hint=${input.idToken}` : ''}`
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    this.revoked.push(refreshToken)
  }
}

interface Harness {
  client: OidcAccountClient
  library: FakeOidcLibrary
  port: number
  store: Map<string, CredentialRecord>
  browsers: string[]
  advanceNow: (ms: number) => void
}

const disposables: Array<() => void> = []

async function createHarness(overrides: Partial<OidcClientConfig> = {}): Promise<Harness> {
  const port = overrides.oidcCallbackPort ?? (await reserveFetchSafePort())
  const { provider, store } = createInMemoryProvider()
  const credentials = new AccountCredentialStore(() => provider)
  const library = new FakeOidcLibrary()
  let nowMs = Date.parse('2026-12-25T06:00:00.000Z')
  const browsers: string[] = []
  const client = new OidcAccountClient({
    credentials,
    config: {
      oidcIssuer: 'https://idp.example/realms/werden',
      oidcClientId: 'dsh-web',
      oidcCallbackPort: port,
      oidcCallbackPath: '/oidc/callback',
      oidcScope: 'openid profile email',
      oidcAccountConsoleUrl: 'https://idp.example/realms/werden/account/',
      oidcRegistrationEnabled: true,
      oidcRegistrationUrl: 'https://idp.example/realms/werden/protocol/openid-connect/registrations',
      oidcPhoneVerificationEnabled: false,
      oidcBrowser: 'system',
      oidcLoginTimeoutMs: 5_000,
      oidcRefreshSkewMs: 60_000,
      ...overrides,
    },
    library,
    now: () => nowMs,
    openBrowser: url => {
      browsers.push(url)
    },
  })
  disposables.push(() => client.dispose())
  return {
    client,
    library,
    port,
    store,
    browsers,
    advanceNow: (ms: number) => {
      nowMs += ms
    },
  }
}

function callbackUrl(port: number, state: string, extra = 'code=code-1'): string {
  return `http://127.0.0.1:${port}/oidc/callback?${extra}&state=${encodeURIComponent(state)}`
}

const openServers: Server[] = []

afterEach(async () => {
  while (disposables.length > 0) disposables.pop()!()
  while (openServers.length > 0) {
    const server = openServers.pop()!
    await new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
})

describe('OidcAccountClient', () => {
  it('exposes the four states and completes the loopback login without leaking tokens', async () => {
    const h = await createHarness()
    await h.client.ready()
    expect(h.client.snapshot()).toMatchObject({ phase: 'unauthenticated' })
    expect(h.client.snapshot().user).toBeUndefined()
    expect(h.client.snapshot().accountConsoleUrl).toBe('https://idp.example/realms/werden/account/')

    const pending = await h.client.beginLogin()
    expect(pending.phase).toBe('pending')
    expect(pending.authorizationUrl).toContain('code_challenge_method=S256')
    expect(pending.authorizationUrl).toContain(encodeURIComponent(`http://127.0.0.1:${h.port}/oidc/callback`))
    expect(h.library.lastRedirectUri).toBe(`http://127.0.0.1:${h.port}/oidc/callback`)
    expect(h.library.lastScope).toBe('openid profile email')
    expect(h.browsers).toEqual([pending.authorizationUrl])

    // Idempotent begin: a second click while pending must not start a second flow/server.
    const again = await h.client.beginLogin()
    expect(again.phase).toBe('pending')
    expect(again.authorizationUrl).toBe(pending.authorizationUrl)
    expect(h.library.startCalls).toBe(1)
    expect(h.browsers).toHaveLength(1)

    const state = stateFrom(pending.authorizationUrl)
    // Forged/stale state must be rejected without cancelling the legitimate pending login.
    const forged = await fetch(callbackUrl(h.port, 'wrong-state'))
    expect(forged.status).toBe(400)
    expect(h.client.snapshot().phase).toBe('pending')

    const callback = await fetch(callbackUrl(h.port, state))
    expect(callback.status).toBe(200)
    expect(await callback.text()).toContain('登录完成')

    await waitFor(() => h.client.snapshot().phase === 'authenticated')
    const authenticated = h.client.snapshot()
    expect(authenticated.user).toEqual({
      displayName: '林夏',
      email: 'researcher@uni.edu.cn',
      emailVerified: true,
      username: 'linxia',
    })
    expect(authenticated.authorizationUrl).toBeUndefined()
    expect(authenticated.expiresAt).toBe('2026-12-25T06:05:00.000Z')
    const serialized = JSON.stringify(authenticated)
    expect(serialized).not.toContain('access-token')
    expect(serialized).not.toContain('refresh-token')
    expect(serialized).not.toContain('id-token')
    expect(serialized).not.toContain('codeVerifier')
    expect(h.library.exchangeCalls).toHaveLength(1)
    expect(h.library.exchangeCalls[0]).toMatchObject({
      state,
      nonce: 'nonce-1',
      codeVerifier: 'verifier-1',
    })
    expect(h.library.exchangeCalls[0]?.callbackUrl).toBe(
      `http://127.0.0.1:${h.port}/oidc/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )

    // Tokens live only in ctx.credentials, as a grant record.
    const record = h.store.get(ACCOUNT_OIDC_KEY)
    expect(record?.kind).toBe('grant')
    const payload = (record as { payload: Record<string, unknown> }).payload
    expect(payload).toMatchObject({
      subject: 'sub-123',
      accessToken: 'access-token-1',
      refreshToken: 'refresh-token-1',
      idToken: 'id-token-1',
      user: { displayName: '林夏', email: 'researcher@uni.edu.cn', emailVerified: true },
    })

    // beginLogin while authenticated is a no-op; the loopback server is closed after the callback.
    const already = await h.client.beginLogin()
    expect(already.phase).toBe('authenticated')
    expect(h.library.startCalls).toBe(1)
    await expect(fetch(callbackUrl(h.port, state))).rejects.toThrow()
  })

  it('cancelLogin releases the callback server and surfaces a cancellable error state', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    const cancelled = await h.client.cancelLogin()
    expect(cancelled.phase).toBe('error')
    expect(cancelled.error).toMatchObject({ code: 'OIDC_CANCELLED', cancelled: true })
    expect(cancelled.error?.message).toBe('登录已取消，可随时重新登录。')
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(false)
    await expect(fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))).rejects.toThrow()

    // A fresh begin after a cancelled state starts a new flow.
    const retried = await h.client.beginLogin()
    expect(retried.phase).toBe('pending')
    expect(h.library.startCalls).toBe(2)
    expect(retried.authorizationUrl).not.toBe(cancelled.authorizationUrl)
  })

  it('maps provider access_denied and token exchange failure to error states without token or verifier leakage', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    const denied = await fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl), 'error=access_denied'))
    expect(denied.status).toBe(200)
    const deniedState = h.client.snapshot()
    expect(deniedState.phase).toBe('error')
    expect(deniedState.error).toMatchObject({ code: 'OIDC_CANCELLED', cancelled: true })

    const second = await h.client.beginLogin()
    h.library.exchangeBehavior = 'throw'
    const failed = await fetch(callbackUrl(h.port, stateFrom(second.authorizationUrl)))
    expect(failed.status).toBe(200)
    await waitFor(() => h.client.snapshot().phase === 'error')
    const errorState = h.client.snapshot()
    expect(errorState.error?.code).toBe('OIDC_TOKEN_EXCHANGE_FAILED')
    expect(errorState.error?.message).toBe('登录未完成，请重试。')
    expect(errorState.error?.message).not.toMatch(/凭证|换取|token|回调|端口|参数/i)
    expect(errorState.error?.cancelled).toBeUndefined()
    expect(JSON.stringify(errorState)).not.toContain('verifier')
    expect(JSON.stringify(errorState)).not.toContain('invalid_grant')
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(false)
  })

  it('reports discovery failure and callback port conflicts as error states', async () => {
    const h = await createHarness()
    h.library.startBehavior = 'throw'
    const failed = await h.client.beginLogin()
    expect(failed.phase).toBe('error')
    expect(failed.error?.code).toBe('OIDC_DISCOVERY_FAILED')
    expect(failed.error?.message).toBe('科研账号服务暂时不可用，请稍后重试。')
    await expect(fetch(callbackUrl(h.port, 'state-1'))).rejects.toThrow()

    const blocker = createServer()
    openServers.push(blocker)
    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject)
      blocker.listen(h.port, '127.0.0.1', () => resolve())
    })
    h.library.startBehavior = 'ok'
    const conflict = await h.client.beginLogin()
    expect(conflict.phase).toBe('error')
    expect(conflict.error?.code).toBe('OIDC_CALLBACK_PORT_IN_USE')
    expect(conflict.error?.message).toBe('登录服务暂时不可用，请稍后重试。')
    expect(conflict.error?.message).not.toContain(String(h.port))
    expect(conflict.error?.message).not.toMatch(/端口|回调|callback|port/i)
  })

  it('times out a pending login and closes the loopback server', async () => {
    const h = await createHarness({ oidcLoginTimeoutMs: 30 })
    const pending = await h.client.beginLogin()
    expect(pending.phase).toBe('pending')
    await waitFor(() => h.client.snapshot().phase === 'error', 2000)
    const timedOut = h.client.snapshot()
    expect(timedOut.error?.code).toBe('OIDC_TIMEOUT')
    expect(timedOut.error?.message).toBe('等待登录超时，请重试。')
    expect(timedOut.error?.cancelled).toBeUndefined()
    await expect(fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))).rejects.toThrow()
  })

  it('rejects an incomplete ID token (missing sub) and stores nothing', async () => {
    const h = await createHarness()
    h.library.claims = { email: 'nobody@uni.edu.cn', email_verified: true, name: '无主体' }
    const pending = await h.client.beginLogin()
    await fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))
    await waitFor(() => h.client.snapshot().phase === 'error')
    expect(h.client.snapshot().error?.code).toBe('OIDC_INVALID_ID_TOKEN')
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(false)
  })

  it('refreshes access tokens single-flight inside the skew window and updates the credential record', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    await fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))
    await waitFor(() => h.client.snapshot().phase === 'authenticated')

    // Still outside the skew window (300s token, 60s skew): no refresh.
    expect(await h.client.ensureFreshAccessToken()).toBe(true)
    expect(h.library.refreshCalls).toHaveLength(0)

    let release!: () => void
    h.library.refreshGate = () => new Promise<void>(resolve => {
      release = resolve
    })
    h.advanceNow(250_000)
    const first = h.client.ensureFreshAccessToken()
    const second = h.client.ensureFreshAccessToken()
    const third = h.client.ensureFreshAccessToken({ force: true })
    await waitFor(() => h.library.refreshCalls.length === 1)
    release()
    await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true])
    expect(h.library.refreshCalls).toEqual(['refresh-token-1'])
    expect(h.library.refreshCalls).toHaveLength(1)

    const refreshed = h.client.snapshot()
    expect(refreshed.phase).toBe('authenticated')
    expect(refreshed.user?.displayName).toBe('林夏（已刷新）')
    const payload = (h.store.get(ACCOUNT_OIDC_KEY) as { payload: Record<string, unknown> }).payload
    expect(payload.accessToken).toBe('access-token-2')
    expect(payload.refreshToken).toBe('refresh-token-2')
    expect(payload.idToken).toBe('id-token-2')
    expect(payload.expiresAt).toBe(Date.parse('2026-12-25T06:04:10.000Z') + 300_000)
    expect(JSON.stringify(refreshed)).not.toContain('access-token')
    expect(JSON.stringify(refreshed)).not.toContain('refresh-token')
  })

  it('clears the credential record and surfaces OIDC_REFRESH_FAILED when refresh is rejected', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    await fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))
    await waitFor(() => h.client.snapshot().phase === 'authenticated')

    h.library.refreshBehavior = 'throw'
    h.advanceNow(250_000)
    await expect(h.client.ensureFreshAccessToken()).resolves.toBe(false)
    const failed = h.client.snapshot()
    expect(failed.phase).toBe('error')
    expect(failed.error?.code).toBe('OIDC_REFRESH_FAILED')
    expect(failed.error?.message).toBe('登录已过期，请重新登录。')
    expect(failed.user).toBeUndefined()
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(false)
    expect(JSON.stringify(failed)).not.toContain('refresh-token')
  })

  it('logout revokes the refresh token, clears credentials, ends the IdP session and returns unauthenticated', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    await fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))
    await waitFor(() => h.client.snapshot().phase === 'authenticated')
    expect(h.browsers).toHaveLength(1)

    const result = await h.client.logout()
    expect(result).toEqual({ oidcLoggedOut: true })
    expect(h.library.revoked).toEqual(['refresh-token-1'])
    expect(h.library.endSessionCalls).toEqual([{ idToken: 'id-token-1' }])
    expect(h.browsers).toHaveLength(2)
    expect(h.browsers[1]).toContain('/protocol/openid-connect/logout')
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(false)
    const snapshot = h.client.snapshot()
    expect(snapshot).toMatchObject({ phase: 'unauthenticated' })
    expect(snapshot.user).toBeUndefined()
    expect(JSON.stringify(result) + JSON.stringify(snapshot)).not.toContain('refresh-token')
  })

  it('logout still succeeds locally when revocation throws and completes a pending login cancellation', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    await fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))
    await waitFor(() => h.client.snapshot().phase === 'authenticated')
    h.library.revokeRefreshToken = async () => {
      throw new Error('revocation offline')
    }
    await expect(h.client.logout()).resolves.toEqual({ oidcLoggedOut: true })
    expect(h.client.snapshot().phase).toBe('unauthenticated')
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(false)

    await h.client.beginLogin()
    await expect(h.client.logout()).resolves.toEqual({ oidcLoggedOut: true })
    expect(h.client.snapshot().phase).toBe('unauthenticated')
    await expect(fetch(callbackUrl(h.port, 'state-3'))).rejects.toThrow()
  })

  it('dispose closes a pending loopback server and leaves no active flow', async () => {
    const h = await createHarness()
    const pending = await h.client.beginLogin()
    h.client.dispose()
    h.client.dispose()
    expect(h.client.snapshot().phase).toBe('unauthenticated')
    await expect(fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))).rejects.toThrow()
    const afterDispose = await h.client.beginLogin()
    expect(afterDispose.error?.code).toBe('OIDC_NOT_AVAILABLE')
  })

  it('defaults registration to enabled (production realm) and exposes the capability switch only', async () => {
    // Account team confirmed registrationAllowed=true + verifyEmail=true in production; registration is live.
    expect(DEFAULT_ACCOUNT_CONFIG.oidcRegistrationEnabled).toBe(true)
    expect(resolveAccountConfig().oidcRegistrationEnabled).toBe(true)
    expect(resolveAccountConfig({ oidcRegistrationEnabled: false }).oidcRegistrationEnabled).toBe(false)
    const on = await createHarness()
    expect(on.client.snapshot()).toMatchObject({ phase: 'unauthenticated', registrationEnabled: true })
    const pending = await on.client.beginLogin()
    expect(pending.phase).toBe('pending')
    expect(pending.registrationEnabled).toBe(true)
    // Disabled: the capability is reported as false and beginRegistration is a no-op (no browser, no pending flow).
    const off = await createHarness({ oidcRegistrationEnabled: false })
    expect(off.client.snapshot()).toMatchObject({ phase: 'unauthenticated', registrationEnabled: false })
    const blocked = await off.client.beginRegistration()
    expect(blocked.phase).toBe('unauthenticated')
    expect(off.library.registrationCalls).toBe(0)
    expect(off.library.startCalls).toBe(0)
    expect(off.browsers).toHaveLength(0)
  })

  it('keeps the registration endpoint internal and phone verification hidden by default', async () => {
    // The endpoint base is configuration for the host flow; it is never exposed as a clickable snapshot URL.
    expect(DEFAULT_ACCOUNT_CONFIG.oidcRegistrationUrl).toBe(
      'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations',
    )
    expect(DEFAULT_ACCOUNT_CONFIG.oidcPhoneVerificationEnabled).toBe(false)
    expect(resolveAccountConfig().oidcRegistrationUrl).toBe(DEFAULT_ACCOUNT_CONFIG.oidcRegistrationUrl)
    expect(resolveAccountConfig().oidcPhoneVerificationEnabled).toBe(false)
    expect(
      resolveAccountConfig({ oidcRegistrationUrl: 'https://accounts.werdenai.com/register?client=dsh-web' }).oidcRegistrationUrl,
    ).toBe('https://accounts.werdenai.com/register?client=dsh-web')
    // Empty string derives the endpoint from oidcIssuer at request time (no hardcoded URL).
    expect(resolveAccountConfig({ oidcRegistrationUrl: '   ' }).oidcRegistrationUrl).toBe('')
    expect(() => resolveAccountConfig({ oidcRegistrationUrl: 'javascript:alert(1)' })).toThrow(TypeError)

    const on = await createHarness({ oidcPhoneVerificationEnabled: true })
    const snapshot = on.client.snapshot()
    expect(snapshot).toMatchObject({ phase: 'unauthenticated', registrationEnabled: true, phoneVerificationEnabled: true })
    expect(snapshot.registrationUrl).toBeUndefined()
    // Capabilities persist across phases via the shared snapshot base.
    const pending = await on.client.beginLogin()
    expect(pending).toMatchObject({ phase: 'pending', registrationEnabled: true, phoneVerificationEnabled: true })
    expect(pending.registrationUrl).toBeUndefined()
    await on.client.cancelLogin()
    expect(on.client.snapshot()).toMatchObject({ phase: 'error', registrationEnabled: true, phoneVerificationEnabled: true })
  })

  it('beginRegistration builds a PKCE registration request, reuses the login loopback callback, and completes authentication', async () => {
    const h = await createHarness({ oidcRegistrationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations' })
    await h.client.ready()
    const pending = await h.client.beginRegistration()
    expect(pending.phase).toBe('pending')
    expect(pending.authorizationUrl).toBeTruthy()
    expect(pending.registrationUrl).toBeUndefined()
    expect(h.library.startCalls).toBe(0)
    expect(h.library.registrationCalls).toBe(1)
    expect(h.library.lastRegistrationEndpoint).toBe('https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations')
    expect(h.library.lastRedirectUri).toBe(`http://127.0.0.1:${h.port}/oidc/callback`)
    expect(h.library.lastScope).toBe('openid profile email')
    const url = new URL(pending.authorizationUrl!)
    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations')
    expect(url.searchParams.get('client_id')).toBe('dsh-web')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('openid profile email')
    expect(url.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${h.port}/oidc/callback`)
    expect(url.searchParams.get('state')).toBe('reg-state-1')
    expect(url.searchParams.get('nonce')).toBe('reg-nonce-1')
    expect(url.searchParams.get('code_challenge')).toBe('reg-challenge-1')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(h.browsers).toEqual([pending.authorizationUrl])

    // Double click while pending is idempotent for both intents: the same in-flight PKCE request is kept.
    const again = await h.client.beginRegistration()
    expect(again.authorizationUrl).toBe(pending.authorizationUrl)
    const loginAgain = await h.client.beginLogin()
    expect(loginAgain.authorizationUrl).toBe(pending.authorizationUrl)
    expect(h.library.registrationCalls).toBe(1)
    expect(h.library.startCalls).toBe(0)
    expect(h.browsers).toHaveLength(1)

    // The loopback callback handles the registration response exactly like login (same verifier/state/nonce exchange).
    const state = stateFrom(pending.authorizationUrl)
    const forged = await fetch(callbackUrl(h.port, 'wrong-state'))
    expect(forged.status).toBe(400)
    expect(h.client.snapshot().phase).toBe('pending')
    const callback = await fetch(callbackUrl(h.port, state))
    expect(callback.status).toBe(200)
    expect(await callback.text()).toContain('登录完成')
    await waitFor(() => h.client.snapshot().phase === 'authenticated')
    expect(h.client.snapshot().user).toMatchObject({ email: 'researcher@uni.edu.cn', displayName: '林夏', emailVerified: true })
    expect(h.library.exchangeCalls).toHaveLength(1)
    expect(h.library.exchangeCalls[0]).toMatchObject({ state, nonce: 'reg-nonce-1', codeVerifier: 'reg-verifier-1' })
    expect(h.store.has(ACCOUNT_OIDC_KEY)).toBe(true)
    // Registration shares the login idempotency: once authenticated, another registration request is a no-op.
    const afterAuth = await h.client.beginRegistration()
    expect(afterAuth.phase).toBe('authenticated')
    expect(h.library.registrationCalls).toBe(1)
  })

  it('cancels a pending registration like login and allows a fresh retry', async () => {
    const h = await createHarness()
    const pending = await h.client.beginRegistration()
    expect(pending.phase).toBe('pending')
    const cancelled = await h.client.cancelLogin()
    expect(cancelled).toMatchObject({ phase: 'error', error: { code: 'OIDC_CANCELLED', cancelled: true } })
    expect(cancelled.authorizationUrl).toBeUndefined()
    await expect(fetch(callbackUrl(h.port, stateFrom(pending.authorizationUrl)))).rejects.toThrow()

    const retry = await h.client.beginRegistration()
    expect(retry.phase).toBe('pending')
    expect(retry.authorizationUrl).not.toBe(pending.authorizationUrl)
    expect(h.library.registrationCalls).toBe(2)
    expect(h.browsers).toHaveLength(2)
  })

  it('derives the registration endpoint from oidcIssuer when oidcRegistrationUrl is empty', async () => {
    const h = await createHarness({ oidcRegistrationUrl: '' })
    const pending = await h.client.beginRegistration()
    expect(pending.phase).toBe('pending')
    expect(h.library.lastRegistrationEndpoint).toBe('https://idp.example/realms/werden/protocol/openid-connect/registrations')
    expect(pending.registrationUrl).toBeUndefined()
  })

  it('OpenIdClientLibrary.startRegistration builds a registrations URL with complete fresh PKCE/state/nonce parameters', async () => {
    const library = new OpenIdClientLibrary({ issuer: 'https://accounts.werdenai.com/realms/werden', clientId: 'dsh-web' })
    const redirectUri = 'http://127.0.0.1:43120/oidc/callback'
    const endpoint = 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations'
    const first = await library.startRegistration({ redirectUri, scope: 'openid profile email', endpoint })
    const second = await library.startRegistration({ redirectUri, scope: 'openid profile email', endpoint })
    const url = new URL(first.url)
    expect(`${url.origin}${url.pathname}`).toBe(endpoint)
    // Every parameter from the account-team template must be present.
    for (const key of ['client_id', 'response_type', 'scope', 'redirect_uri', 'state', 'nonce', 'code_challenge', 'code_challenge_method']) {
      expect(url.searchParams.get(key), `missing ${key}`).toBeTruthy()
    }
    expect(url.searchParams.get('client_id')).toBe('dsh-web')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('openid profile email')
    expect(url.searchParams.get('redirect_uri')).toBe(redirectUri)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toBe(first.state)
    expect(url.searchParams.get('nonce')).toBe(first.nonce)
    const challenge = url.searchParams.get('code_challenge')
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // code_challenge = BASE64URL(SHA-256(code_verifier)) for the verifier kept in the pending flow.
    const expectedChallenge = createHash('sha256').update(first.codeVerifier).digest('base64url')
    expect(challenge).toBe(expectedChallenge)
    expect(first.codeVerifier.length).toBeGreaterThanOrEqual(43)
    // Each request gets fresh state/nonce/verifier/challenge (never a reusable static URL).
    const next = new URL(second.url)
    expect(next.searchParams.get('state')).not.toBe(url.searchParams.get('state'))
    expect(next.searchParams.get('nonce')).not.toBe(url.searchParams.get('nonce'))
    expect(next.searchParams.get('code_challenge')).not.toBe(challenge)
    expect(second.codeVerifier).not.toBe(first.codeVerifier)
  })
})

describe('WerdenAccountService OIDC integration', () => {
  it('merges OIDC four-state snapshots, authenticates the account summary, and clears on logout', async () => {
    const port = await reserveFetchSafePort()
    const { provider, store } = createInMemoryProvider()
    const library = new FakeOidcLibrary()
    const ctx = {
      get: (name: string) => (name === 'credentials' ? provider : undefined),
      emit: () => undefined,
    } as unknown as Context
    const service = new WerdenAccountService(
      ctx,
      {
        oidcEnabled: true,
        oidcBrowser: 'none',
        oidcCallbackPort: port,
        oidcLoginTimeoutMs: 5_000,
        oidcAccountConsoleUrl: 'https://idp.example/realms/werden/account/',
      },
      { oidcLibrary: library },
    )
    disposables.push(() => service.dispose())

    const initial = await service.getSnapshotSummary()
    expect(initial.oidc?.phase).toBe('unauthenticated')
    expect(initial.status).toBe('unauthenticated')

    const pending = await service.beginOidcLogin()
    expect(pending.oidc).toMatchObject({ phase: 'pending' })
    expect(pending.oidc?.authorizationUrl).toBeTruthy()
    expect(JSON.stringify(pending)).not.toContain('access-token')

    const pendingState = await fetch(callbackUrl(port, stateFrom(pending.oidc?.authorizationUrl)))
    expect(pendingState.status).toBe(200)
    await waitFor(() => service.getOidcState()?.phase === 'authenticated')

    const authenticated = await service.getSnapshotSummary()
    expect(authenticated.status).toBe('authenticated')
    expect(authenticated.user).toMatchObject({
      email: 'researcher@uni.edu.cn',
      username: '林夏',
      emailVerified: true,
    })
    expect(authenticated.oidc).toMatchObject({
      phase: 'authenticated',
      user: { displayName: '林夏', email: 'researcher@uni.edu.cn', emailVerified: true },
    })
    const serialized = JSON.stringify(authenticated)
    expect(serialized).not.toContain('access-token')
    expect(serialized).not.toContain('refresh-token')
    expect(serialized).not.toContain('id-token')
    expect(serialized).not.toContain('verifier')
    expect(store.has(ACCOUNT_OIDC_KEY)).toBe(true)

    const refreshed = await service.refreshOidcSession()
    expect(refreshed.oidc?.phase).toBe('authenticated')
    expect(library.refreshCalls).toHaveLength(1)

    const logout = await service.logout()
    expect(logout).toMatchObject({ loggedOut: true, oidcLoggedOut: true })
    expect(store.has(ACCOUNT_OIDC_KEY)).toBe(false)
    const after = await service.getSnapshotSummary()
    expect(after.status).toBe('unauthenticated')
    expect(after.oidc?.phase).toBe('unauthenticated')
    expect(after.user).toBeUndefined()
    expect(JSON.stringify(after)).not.toContain('access-token')
  })

  it('cancelOidcLogin returns the cancelled error state and dispose closes the loopback listener', async () => {
    const port = await reserveFetchSafePort()
    const { provider } = createInMemoryProvider()
    const library = new FakeOidcLibrary()
    const ctx = {
      get: (name: string) => (name === 'credentials' ? provider : undefined),
      emit: () => undefined,
    } as unknown as Context
    const service = new WerdenAccountService(
      ctx,
      { oidcEnabled: true, oidcBrowser: 'none', oidcCallbackPort: port },
      { oidcLibrary: library },
    )
    const pending = await service.beginOidcLogin()
    const cancelled = await service.cancelOidcLogin()
    expect(cancelled.oidc).toMatchObject({ phase: 'error', error: { code: 'OIDC_CANCELLED', cancelled: true } })
    await expect(fetch(callbackUrl(port, stateFrom(pending.oidc?.authorizationUrl)))).rejects.toThrow()

    await service.beginOidcLogin()
    service.dispose()
    expect(service.getOidcState()?.phase).toBe('unauthenticated')
  })

  it('beginOidcRegistration returns a pending registration snapshot and cancelOidcLogin cancels it like login', async () => {
    const port = await reserveFetchSafePort()
    const { provider } = createInMemoryProvider()
    const library = new FakeOidcLibrary()
    const ctx = {
      get: (name: string) => (name === 'credentials' ? provider : undefined),
      emit: () => undefined,
    } as unknown as Context
    const service = new WerdenAccountService(
      ctx,
      { oidcEnabled: true, oidcBrowser: 'none', oidcCallbackPort: port },
      { oidcLibrary: library },
    )
    disposables.push(() => service.dispose())
    const pending = await service.beginOidcRegistration()
    expect(pending.oidc).toMatchObject({ phase: 'pending', registrationEnabled: true })
    expect(pending.oidc?.authorizationUrl).toContain(
      'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations?',
    )
    expect(pending.oidc?.authorizationUrl).toContain('code_challenge_method=S256')
    expect(pending.oidc?.authorizationUrl).toContain('code_challenge=reg-challenge-1')
    expect(pending.oidc?.registrationUrl).toBeUndefined()
    expect(JSON.stringify(pending)).not.toContain('reg-verifier')
    expect(library.registrationCalls).toBe(1)
    expect(library.startCalls).toBe(0)
    const cancelled = await service.cancelOidcLogin()
    expect(cancelled.oidc).toMatchObject({ phase: 'error', error: { code: 'OIDC_CANCELLED', cancelled: true } })
    // After cancellation a fresh registration can start (the cancelled error state is cleared).
    const retry = await service.beginOidcRegistration()
    expect(retry.oidc?.phase).toBe('pending')
    expect(library.registrationCalls).toBe(2)

    // Disabled in config: the route-level service call is a no-op (no new pending flow).
    const disabledLibrary = new FakeOidcLibrary()
    const disabled = new WerdenAccountService(
      ctx,
      { oidcEnabled: true, oidcBrowser: 'none', oidcCallbackPort: await reserveFetchSafePort(), oidcRegistrationEnabled: false },
      { oidcLibrary: disabledLibrary },
    )
    disposables.push(() => disabled.dispose())
    const blocked = await disabled.beginOidcRegistration()
    expect(blocked.oidc).toMatchObject({ phase: 'unauthenticated', registrationEnabled: false })
    expect(disabledLibrary.registrationCalls).toBe(0)
  })
})
