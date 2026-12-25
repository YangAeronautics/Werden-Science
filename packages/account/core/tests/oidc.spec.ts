import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { afterEach, describe, expect, it } from 'vitest'
import { AccountCredentialStore, ACCOUNT_OIDC_KEY, ACCOUNT_SESSION_KEY, SESSION_GRANT_VERSION } from '../src/credentials.ts'
import { DEFAULT_ACCOUNT_CONFIG, resolveAccountConfig } from '../src/config.ts'
import {
  OidcAccountClient,
  type OidcAuthorizationExchange,
  type OidcClientConfig,
  type OidcClientLibrary,
  type OidcTokenResponse,
} from '../src/oidc.ts'
import { WerdenAccountService } from '../src/service.ts'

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

// WHATWG fetch rejects a fixed set of "bad ports" (e.g. 6665-6669). The OS ephemeral pool can
// occasionally hand one out, which would make the local OIDC callback fetch fail with `bad port`.
const FETCH_BLOCKED_PORTS = new Set([6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080])
async function freePort(): Promise<number> {
  for (;;) {
    const server = createServer()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const port = (server.address() as AddressInfo).port
    await new Promise<void>(resolve => server.close(() => resolve()))
    if (!FETCH_BLOCKED_PORTS.has(port)) return port
  }
}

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
  const port = overrides.oidcCallbackPort ?? (await freePort())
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
      oidcRegistrationEnabled: false,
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

  it('keeps registration off by default and exposes it only when the host capability is enabled', async () => {
    expect(DEFAULT_ACCOUNT_CONFIG.oidcRegistrationEnabled).toBe(false)
    expect(resolveAccountConfig().oidcRegistrationEnabled).toBe(false)
    expect(resolveAccountConfig({ oidcRegistrationEnabled: true }).oidcRegistrationEnabled).toBe(true)
    const off = await createHarness()
    expect(off.client.snapshot()).toMatchObject({ phase: 'unauthenticated', registrationEnabled: false })
    const on = await createHarness({ oidcRegistrationEnabled: true })
    expect(on.client.snapshot()).toMatchObject({ phase: 'unauthenticated', registrationEnabled: true })
    const pending = await on.client.beginLogin()
    expect(pending.phase).toBe('pending')
    expect(pending.registrationEnabled).toBe(true)
  })
})

describe('WerdenAccountService OIDC integration', () => {
  it('merges OIDC four-state snapshots, authenticates the account summary, and clears on logout', async () => {
    const port = await freePort()
    const { provider, store } = createInMemoryProvider()
    const library = new FakeOidcLibrary()
    const ctx = {
      get: (name: string) => (name === 'credentials' ? provider : undefined),
      emit: () => undefined,
    } as unknown as Context
    const service = new WerdenAccountService(
      ctx,
      {
        apiBaseUrl: '',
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
    const port = await freePort()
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

  it('only carries legacy cloud wallet/orgs when the OIDC email matches the legacy identity', async () => {
    const cases = [
      { cloudEmail: 'legacy@uni.edu.cn', keep: false },
      { cloudEmail: 'researcher@uni.edu.cn', keep: true },
    ]
    for (const testCase of cases) {
      const port = await freePort()
      const { provider, store } = createInMemoryProvider()
      store.set(ACCOUNT_SESSION_KEY, {
        kind: 'grant',
        payload: {
          version: SESSION_GRANT_VERSION,
          sessionToken: 'legacy-session',
          deviceIdHash: 'device-hash',
          userId: 'legacy-cloud-user',
          email: testCase.cloudEmail,
          activeOrgId: 'org-1',
          apiBaseUrl: 'https://cloud.example',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      } as CredentialRecord)
      const library = new FakeOidcLibrary()
      library.claims = { ...library.claims, email: 'researcher@uni.edu.cn', email_verified: true, name: '林夏' }
      const fetchImpl: typeof fetch = async input => {
        if (String(input).includes('/api/v1/me')) {
          return Response.json({
            user: { id: 'legacy-cloud-user', email: testCase.cloudEmail, username: '旧云用户', accountTier: 'pro', emailVerified: true },
            activeOrg: { id: 'org-1', kind: 'personal', name: '个人钱包', role: 'owner' },
            orgs: [{ id: 'org-1', kind: 'personal', name: '个人钱包', role: 'owner' }],
            wallet: { promoMicroCny: 15_000_000, planMicroCny: 0, cashMicroCny: 113_500_000, totalMicroCny: 128_500_000, invoiceableMicroCny: 113_500_000 },
            paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
          })
        }
        return Response.json({ error: { message: 'unexpected request' } }, { status: 404 })
      }
      const ctx = {
        get: (name: string) => (name === 'credentials' ? provider : undefined),
        emit: () => undefined,
      } as unknown as Context
      const service = new WerdenAccountService(
        ctx,
        {
          apiBaseUrl: 'https://cloud.example',
          oidcEnabled: true,
          oidcBrowser: 'none',
          oidcCallbackPort: port,
          oidcLoginTimeoutMs: 5_000,
        },
        { oidcLibrary: library, fetchImpl },
      )
      disposables.push(() => service.dispose())
      const pending = await service.beginOidcLogin()
      const callback = await fetch(callbackUrl(port, stateFrom(pending.oidc?.authorizationUrl)))
      expect(callback.status).toBe(200)
      await waitFor(() => service.getOidcState()?.phase === 'authenticated')
      const snapshot = await service.getSnapshotSummary()
      expect(snapshot.status).toBe('authenticated')
      expect(snapshot.user).toMatchObject({ email: 'researcher@uni.edu.cn', username: '林夏' })
      expect(snapshot.oidc?.phase).toBe('authenticated')
      if (testCase.keep) {
        expect(snapshot.user?.id).toBe('legacy-cloud-user')
        expect(snapshot.wallet?.totalMicroCny).toBe(128_500_000)
        expect(snapshot.orgs).toHaveLength(1)
        expect(snapshot.activeOrg?.id).toBe('org-1')
      } else {
        expect(snapshot.user?.id).not.toBe('legacy-cloud-user')
        expect(snapshot.wallet).toBeUndefined()
        expect(snapshot.orgs).toBeUndefined()
        expect(snapshot.activeOrg).toBeUndefined()
        expect(snapshot.usageSyncedAt).toBeUndefined()
        expect(JSON.stringify(snapshot)).not.toContain('legacy@uni.edu.cn')
      }
      service.dispose()
    }
  })
})
