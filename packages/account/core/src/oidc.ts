/**
 * DSH standard OIDC account client.
 *
 * Authorization Code + PKCE (S256) through the mature `openid-client` library, a fixed loopback
 * redirect on 127.0.0.1, token storage exclusively in `ctx.credentials`, single-flight refresh and
 * logout cleanup. The renderer only ever sees a four-state snapshot with a read-only account
 * summary; access/refresh/id tokens never leave this module or the credential record.
 */
import { spawn } from 'node:child_process'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import * as oidc from 'openid-client'
import type {
  AccountOidcError,
  AccountOidcPhase,
  AccountOidcState,
  AccountOidcUser,
} from '@werden-science/dsh-contracts'
import type { AccountConfig } from './config.ts'
import type { AccountCredentialStore, StoredOidcSession, StoredOidcUser } from './credentials.ts'

export interface OidcAuthorizationStart {
  readonly url: string
  readonly state: string
  readonly nonce: string
  readonly codeVerifier: string
}

export interface OidcTokenResponse {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly idToken?: string
  readonly expiresInSeconds?: number
  readonly claims?: Record<string, unknown>
}

export interface OidcAuthorizationExchange {
  readonly callbackUrl: string
  readonly state: string
  readonly nonce: string
  readonly codeVerifier: string
}

/** Thin seam over `openid-client`; tests inject a deterministic fake, production uses the real library. */
export interface OidcClientLibrary {
  startAuthorization(input: { redirectUri: string; scope: string }): Promise<OidcAuthorizationStart>
  /**
   * Builds a fresh registration authorization request against the IdP registrations endpoint with the same
   * PKCE/state/nonce parameters as login. Registration is not a static page: a bare URL is rejected by Keycloak.
   */
  startRegistration(input: { redirectUri: string; scope: string; endpoint: string }): Promise<OidcAuthorizationStart>
  exchangeAuthorizationCode(input: OidcAuthorizationExchange): Promise<OidcTokenResponse>
  refreshAccessToken(refreshToken: string): Promise<OidcTokenResponse>
  buildEndSessionUrl(input: { idToken?: string }): Promise<string | undefined>
  revokeRefreshToken(refreshToken: string): Promise<void>
}

function tokenClaims(tokens: { claims?: () => unknown }): Record<string, unknown> | undefined {
  if (typeof tokens.claims !== 'function') return undefined
  try {
    const claims = tokens.claims()
    return typeof claims === 'object' && claims !== null && !Array.isArray(claims)
      ? (claims as Record<string, unknown>)
      : undefined
  } catch (error) {
    // A missing or malformed ID token is reported by the caller as OIDC_INVALID_ID_TOKEN; never log it.
    void error
    return undefined
  }
}

function toTokenResponse(tokens: oidc.TokenEndpointResponse & { claims?: () => unknown }): OidcTokenResponse {
  if (typeof tokens.access_token !== 'string' || tokens.access_token.trim().length === 0) {
    throw new Error('OIDC token endpoint response is missing access_token')
  }
  const claims = tokenClaims(tokens)
  const expiresIn = typeof tokens.expires_in === 'number' && Number.isFinite(tokens.expires_in) ? tokens.expires_in : undefined
  return {
    accessToken: tokens.access_token,
    ...(typeof tokens.refresh_token === 'string' && tokens.refresh_token.trim().length > 0
      ? { refreshToken: tokens.refresh_token }
      : {}),
    ...(typeof tokens.id_token === 'string' && tokens.id_token.trim().length > 0 ? { idToken: tokens.id_token } : {}),
    ...(expiresIn !== undefined ? { expiresInSeconds: expiresIn } : {}),
    ...(claims ? { claims } : {}),
  }
}

/** Production OIDC operations backed by openid-client (discovery, PKCE, code exchange, refresh, revocation, end-session). */
export class OpenIdClientLibrary implements OidcClientLibrary {
  private configuration: oidc.Configuration | undefined

  constructor(
    private readonly options: { readonly issuer: string; readonly clientId: string },
  ) {}

  private async config(): Promise<oidc.Configuration> {
    if (!this.configuration) {
      this.configuration = await oidc.discovery(
        new URL(this.options.issuer),
        this.options.clientId,
        undefined,
        oidc.None(),
      )
    }
    return this.configuration
  }

  async startAuthorization(input: { redirectUri: string; scope: string }): Promise<OidcAuthorizationStart> {
    const config = await this.config()
    const codeVerifier = oidc.randomPKCECodeVerifier()
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier)
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: input.redirectUri,
      scope: input.scope,
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })
    return { url: url.href, state, nonce, codeVerifier }
  }

  async startRegistration(input: { redirectUri: string; scope: string; endpoint: string }): Promise<OidcAuthorizationStart> {
    // Reuse openid-client's PKCE/state/nonce generators; the only difference from login is the endpoint
    // (Keycloak's /protocol/openid-connect/registrations). A bare endpoint URL returns HTTP 400 without them.
    const codeVerifier = oidc.randomPKCECodeVerifier()
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier)
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const url = new URL(input.endpoint)
    url.searchParams.set('client_id', this.options.clientId)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', input.scope)
    url.searchParams.set('redirect_uri', input.redirectUri)
    url.searchParams.set('state', state)
    url.searchParams.set('nonce', nonce)
    url.searchParams.set('code_challenge', codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
    return { url: url.href, state, nonce, codeVerifier }
  }

  async exchangeAuthorizationCode(input: OidcAuthorizationExchange): Promise<OidcTokenResponse> {
    const config = await this.config()
    const tokens = await oidc.authorizationCodeGrant(config, new URL(input.callbackUrl), {
      pkceCodeVerifier: input.codeVerifier,
      expectedState: input.state,
      expectedNonce: input.nonce,
    })
    return toTokenResponse(tokens)
  }

  async refreshAccessToken(refreshToken: string): Promise<OidcTokenResponse> {
    const config = await this.config()
    const tokens = await oidc.refreshTokenGrant(config, refreshToken)
    return toTokenResponse(tokens)
  }

  async buildEndSessionUrl(input: { idToken?: string }): Promise<string | undefined> {
    try {
      const config = await this.config()
      if (!config.serverMetadata().end_session_endpoint) return undefined
      const url = oidc.buildEndSessionUrl(config, {
        client_id: this.options.clientId,
        ...(input.idToken ? { id_token_hint: input.idToken } : {}),
      })
      return url.href
    } catch (error) {
      // Discovery/network failure must not block local logout cleanup.
      void error
      return undefined
    }
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    const config = await this.config()
    if (!config.serverMetadata().revocation_endpoint) return
    await oidc.tokenRevocation(config, refreshToken, { token_type_hint: 'refresh_token' })
  }
}

export type OidcClientConfig = Pick<
  AccountConfig,
  | 'oidcIssuer'
  | 'oidcClientId'
  | 'oidcCallbackPort'
  | 'oidcCallbackPath'
  | 'oidcScope'
  | 'oidcAccountConsoleUrl'
  | 'oidcRegistrationEnabled'
  | 'oidcRegistrationUrl'
  | 'oidcPhoneVerificationEnabled'
  | 'oidcBrowser'
  | 'oidcLoginTimeoutMs'
  | 'oidcRefreshSkewMs'
>

export interface OidcAccountClientDeps {
  readonly credentials: AccountCredentialStore
  readonly config: OidcClientConfig
  readonly library?: OidcClientLibrary
  readonly now?: () => number
  readonly openBrowser?: (url: string) => void
}

interface PendingLogin {
  readonly state: string
  readonly nonce: string
  readonly codeVerifier: string
  readonly authorizationUrl: string
  readonly redirectUri: string
  readonly startedAt: string
  readonly server: Server
  timer: ReturnType<typeof setTimeout> | undefined
  handling: boolean
  released: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function buildOidcUser(claims: Record<string, unknown> | undefined): { subject: string; user: StoredOidcUser } | undefined {
  if (!isRecord(claims)) return undefined
  const subject = typeof claims.sub === 'string' ? claims.sub.trim() : ''
  if (!subject) return undefined
  const email = typeof claims.email === 'string' ? claims.email.trim() : ''
  const name = typeof claims.name === 'string' && claims.name.trim().length > 0 ? claims.name.trim() : undefined
  const preferred =
    typeof claims.preferred_username === 'string' && claims.preferred_username.trim().length > 0
      ? claims.preferred_username.trim()
      : undefined
  return {
    subject,
    user: {
      displayName: name ?? preferred ?? (email.length > 0 ? email : subject),
      email,
      emailVerified: claims.email_verified === true,
      username: preferred ?? name ?? null,
    },
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, char => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function callbackPage(title: string, message: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f6f7f9;color:#111827;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:420px;margin:24px;padding:28px 32px;border:1px solid #e5e7eb;border-radius:18px;background:#fff}h1{margin:0 0 10px;font-size:19px}p{margin:0;font-size:14px;line-height:1.6;color:#4b5563}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`
}

/** Opens an http(s) URL in the OS default browser without a shell (no command injection from query strings). */
export function openSystemBrowser(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch (error) {
    void error
    return
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return
  let command: string
  let args: string[]
  if (process.platform === 'win32') {
    command = 'rundll32.exe'
    args = ['url.dll,FileProtocolHandler', parsed.href]
  } else if (process.platform === 'darwin') {
    command = 'open'
    args = [parsed.href]
  } else {
    command = 'xdg-open'
    args = [parsed.href]
  }
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
  child.on('error', (error) => {
    void error
  })
  child.unref()
}

export class OidcAccountClient {
  private readonly credentials: AccountCredentialStore
  private readonly config: OidcClientConfig
  private readonly library: OidcClientLibrary
  private readonly now: () => number
  private readonly openBrowser: (url: string) => void

  private phase: AccountOidcPhase = 'unauthenticated'
  private error: AccountOidcError | undefined
  private session: StoredOidcSession | undefined
  private pending: PendingLogin | undefined
  private refreshInFlight: Promise<boolean> | undefined
  private readyOnce: Promise<void> | undefined
  private disposed = false

  constructor(deps: OidcAccountClientDeps) {
    this.credentials = deps.credentials
    this.config = deps.config
    this.library =
      deps.library ??
      new OpenIdClientLibrary({ issuer: deps.config.oidcIssuer, clientId: deps.config.oidcClientId })
    this.now = deps.now ?? (() => Date.now())
    this.openBrowser = deps.openBrowser ?? openSystemBrowser
  }

  get redirectUri(): string {
    return `http://127.0.0.1:${this.config.oidcCallbackPort}${this.config.oidcCallbackPath}`
  }

  /** Loads a previously stored OIDC session once; unreadable or absent records mean signed out. */
  async ready(): Promise<void> {
    if (this.readyOnce) return this.readyOnce
    this.readyOnce = (async () => {
      let stored: StoredOidcSession | undefined
      try {
        stored = await this.credentials.readOidcSession()
      } catch (error) {
        void error
        stored = undefined
      }
      if (stored && !this.disposed) {
        this.session = stored
        this.phase = 'authenticated'
        this.error = undefined
      }
    })()
    return this.readyOnce
  }

  /** Read-only state for the renderer. Never includes tokens, verifier, nonce or raw IdP errors. */
  snapshot(): AccountOidcState {
    const base = {
      issuer: this.config.oidcIssuer,
      registrationEnabled: this.config.oidcRegistrationEnabled,
      phoneVerificationEnabled: this.config.oidcPhoneVerificationEnabled,
      ...(this.config.oidcAccountConsoleUrl ? { accountConsoleUrl: this.config.oidcAccountConsoleUrl } : {}),
    }
    if (this.phase === 'authenticated' && this.session) {
      return {
        ...base,
        phase: 'authenticated',
        user: this.session.user,
        expiresAt: new Date(this.session.expiresAt).toISOString(),
      }
    }
    if (this.phase === 'pending' && this.pending) {
      return {
        ...base,
        phase: 'pending',
        authorizationUrl: this.pending.authorizationUrl,
        startedAt: this.pending.startedAt,
      }
    }
    if (this.phase === 'error' && this.error) {
      return { ...base, phase: 'error', error: this.error }
    }
    return { ...base, phase: 'unauthenticated' }
  }

  private setError(code: string, message: string, cancelled: boolean): void {
    this.phase = 'error'
    this.error = { code, message, ...(cancelled ? { cancelled: true } : {}) }
  }

  private releasePending(pending: PendingLogin): Promise<void> {
    if (pending.released) return Promise.resolve()
    pending.released = true
    if (pending.timer) {
      clearTimeout(pending.timer)
      pending.timer = undefined
    }
    return new Promise<void>(resolve => {
      try {
        pending.server.close(() => resolve())
        pending.server.closeAllConnections()
      } catch (error) {
        void error
        resolve()
      }
    })
  }

  /** Marks the callback request as answered and releases the loopback server after the response is flushed. */
  private respondThenRelease(pending: PendingLogin, res: ServerResponse, status: number, html: string): void {
    res.once('finish', () => {
      void this.releasePending(pending)
    })
    this.respondHtml(res, status, html)
  }

  private markFailed(pending: PendingLogin, code: string, message: string, cancelled: boolean): void {
    if (this.pending !== pending) return
    this.pending = undefined
    this.setError(code, message, cancelled)
  }

  private async failPending(pending: PendingLogin, code: string, message: string, cancelled: boolean): Promise<void> {
    this.markFailed(pending, code, message, cancelled)
    await this.releasePending(pending)
  }

  private listenLoopback(): Promise<Server> {
    return new Promise<Server>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleCallback(req, res)
      })
      const onError = (error: Error) => {
        server.removeListener('listening', onListening)
        try {
          server.close()
        } catch (closeError) {
          void closeError
        }
        reject(error)
      }
      const onListening = () => {
        server.removeListener('error', onError)
        server.on('error', (error) => {
          void error
          const pending = this.pending
          if (pending && pending.server === server) {
            void this.failPending(pending, 'OIDC_CALLBACK_ERROR', '登录服务暂时不可用，请稍后重试。', false)
          }
        })
        resolve(server)
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(this.config.oidcCallbackPort, '127.0.0.1')
    })
  }

  /** Internal registration endpoint (base URL; PKCE/state/nonce parameters are appended per request). */
  private registrationEndpoint(): string {
    const configured = this.config.oidcRegistrationUrl.trim()
    if (configured) return configured
    return `${this.config.oidcIssuer.replace(/\/+$/, '')}/protocol/openid-connect/registrations`
  }

  /**
   * Starts a browser login. Idempotent while pending or authenticated (returns the current snapshot)
   * so a double click cannot open two callback servers or invalidate the in-flight PKCE verifier.
   */
  async beginLogin(): Promise<AccountOidcState> {
    return this.beginFlow('login')
  }

  /**
   * Starts a browser registration using the same PKCE/state/nonce, loopback callback, pending state, timeout,
   * cancellation and code-exchange path as login; only the authorization endpoint differs (`/registrations`).
   * Idempotent while pending or authenticated; a no-op when `oidcRegistrationEnabled` is false.
   */
  async beginRegistration(): Promise<AccountOidcState> {
    return this.beginFlow('register')
  }

  private async beginFlow(kind: 'login' | 'register'): Promise<AccountOidcState> {
    await this.ready()
    if (this.disposed) {
      this.setError('OIDC_NOT_AVAILABLE', '科研账号登录暂不可用，请稍后重试。', false)
      return this.snapshot()
    }
    if (kind === 'register' && !this.config.oidcRegistrationEnabled) return this.snapshot()
    if (this.phase === 'pending' && this.pending) return this.snapshot()
    if (this.phase === 'authenticated' && this.session) return this.snapshot()

    const previous = this.pending
    if (previous) await this.failPending(previous, 'OIDC_CANCELLED', '登录已取消，可随时重新登录。', true)
    this.error = undefined

    let auth: OidcAuthorizationStart
    try {
      auth =
        kind === 'register'
          ? await this.library.startRegistration({
              redirectUri: this.redirectUri,
              scope: this.config.oidcScope,
              endpoint: this.registrationEndpoint(),
            })
          : await this.library.startAuthorization({ redirectUri: this.redirectUri, scope: this.config.oidcScope })
    } catch (error) {
      void error
      this.setError('OIDC_DISCOVERY_FAILED', '科研账号服务暂时不可用，请稍后重试。', false)
      return this.snapshot()
    }

    let server: Server
    try {
      server = await this.listenLoopback()
    } catch (error) {
      void error
      this.setError('OIDC_CALLBACK_PORT_IN_USE', '登录服务暂时不可用，请稍后重试。', false)
      return this.snapshot()
    }

    const pending: PendingLogin = {
      state: auth.state,
      nonce: auth.nonce,
      codeVerifier: auth.codeVerifier,
      authorizationUrl: auth.url,
      redirectUri: this.redirectUri,
      startedAt: new Date(this.now()).toISOString(),
      server,
      timer: undefined,
      handling: false,
      released: false,
    }
    this.pending = pending
    this.phase = 'pending'
    const timer = setTimeout(() => {
      void this.expirePending(pending)
    }, this.config.oidcLoginTimeoutMs)
    timer.unref?.()
    pending.timer = timer
    this.openAuthorizationUrl(pending.authorizationUrl)
    return this.snapshot()
  }

  private async expirePending(pending: PendingLogin): Promise<void> {
    if (this.pending !== pending) return
    await this.failPending(pending, 'OIDC_TIMEOUT', '等待登录超时，请重试。', false)
  }

  private openAuthorizationUrl(url: string): void {
    if (this.config.oidcBrowser !== 'system') return
    try {
      this.openBrowser(url)
    } catch (error) {
      void error
    }
  }

  /** Cancels a pending login; the UI renders the error/cancel state with a retry entry. */
  async cancelLogin(): Promise<AccountOidcState> {
    await this.ready()
    const pending = this.pending
    if (pending) await this.failPending(pending, 'OIDC_CANCELLED', '登录已取消，可随时重新登录。', true)
    return this.snapshot()
  }

  private respondHtml(res: ServerResponse, status: number, html: string): void {
    if (res.writableEnded || res.destroyed) return
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    })
    res.end(html)
  }

  private async handleCallback(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      // The base MUST carry the loopback port: openid-client derives the token request's
      // `redirect_uri` from this URL, and Keycloak only accepts the exact registered URI.
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.config.oidcCallbackPort}`)
      if ((req.method ?? 'GET') !== 'GET' || url.pathname !== this.config.oidcCallbackPath) {
        this.respondHtml(res, 404, callbackPage('页面不存在', '请返回科研智能体。'))
        return
      }
      const pending = this.pending
      if (!pending) {
        this.respondHtml(res, 400, callbackPage('登录请求已失效', '请返回科研智能体重新发起登录。'))
        return
      }
      if (pending.handling) {
        this.respondHtml(res, 409, callbackPage('正在处理登录结果', '请稍候，无需重复打开此页面。'))
        return
      }
      if (url.searchParams.get('state') !== pending.state) {
        // A stale or forged callback must not cancel the legitimate pending login.
        this.respondHtml(res, 400, callbackPage('登录校验未通过', '登录状态不匹配，请返回科研智能体重新发起登录。'))
        return
      }
      const providerError = url.searchParams.get('error')
      if (providerError) {
        pending.handling = true
        const cancelled = providerError === 'access_denied'
        this.markFailed(
          pending,
          cancelled ? 'OIDC_CANCELLED' : 'OIDC_PROVIDER_ERROR',
          cancelled ? '登录已取消，可随时重新登录。' : '登录未完成，请重试。',
          cancelled,
        )
        this.respondThenRelease(
          pending,
          res,
          200,
          callbackPage(cancelled ? '已取消登录' : '登录未完成', '可以关闭此页面并返回科研智能体。'),
        )
        return
      }
      const code = url.searchParams.get('code')
      if (!code) {
        pending.handling = true
        this.markFailed(pending, 'OIDC_CALLBACK_INVALID', '登录未完成，请重试。', false)
        this.respondThenRelease(pending, res, 400, callbackPage('登录未完成', '可以关闭此页面并返回科研智能体。'))
        return
      }

      pending.handling = true
      let tokens: OidcTokenResponse
      try {
        tokens = await this.library.exchangeAuthorizationCode({
          callbackUrl: url.href,
          state: pending.state,
          nonce: pending.nonce,
          codeVerifier: pending.codeVerifier,
        })
      } catch (error) {
        void error
        this.markFailed(pending, 'OIDC_TOKEN_EXCHANGE_FAILED', '登录未完成，请重试。', false)
        this.respondThenRelease(pending, res, 200, callbackPage('登录未完成', '可以关闭此页面并返回科研智能体重试。'))
        return
      }
      if (this.pending !== pending) {
        // Cancelled, timed out or disposed while the code exchange was in flight: never resurrect the session.
        this.respondHtml(res, 409, callbackPage('登录请求已取消', '请返回科研智能体重新发起登录。'))
        return
      }
      const identity = buildOidcUser(tokens.claims)
      if (!identity) {
        this.markFailed(pending, 'OIDC_INVALID_ID_TOKEN', '登录未完成，请重试。', false)
        this.respondThenRelease(pending, res, 200, callbackPage('登录未完成', '可以关闭此页面并返回科研智能体重试。'))
        return
      }
      const nowMs = this.now()
      const expiresIn = tokens.expiresInSeconds ?? 300
      const previous = this.session
      const refreshToken = tokens.refreshToken ?? previous?.refreshToken
      const idToken = tokens.idToken ?? previous?.idToken
      let stored: StoredOidcSession
      try {
        stored = await this.credentials.writeOidcSession({
          issuer: this.config.oidcIssuer,
          clientId: this.config.oidcClientId,
          subject: identity.subject,
          user: identity.user,
          accessToken: tokens.accessToken,
          ...(refreshToken ? { refreshToken } : {}),
          ...(idToken ? { idToken } : {}),
          expiresAt: nowMs + Math.max(0, expiresIn) * 1000,
          updatedAt: new Date(nowMs).toISOString(),
        })
      } catch (error) {
        void error
        this.markFailed(pending, 'OIDC_STORAGE_FAILED', '无法保存登录状态，请稍后重试。', false)
        this.respondThenRelease(pending, res, 200, callbackPage('登录未完成', '可以关闭此页面并返回科研智能体重试。'))
        return
      }
      this.session = stored
      this.phase = 'authenticated'
      this.error = undefined
      this.pending = undefined
      this.respondThenRelease(pending, res, 200, callbackPage('登录完成', '科研账号已登录，可以关闭此页面并返回科研智能体。'))
    } catch (error) {
      void error
      this.respondHtml(res, 500, callbackPage('登录未完成', '请返回科研智能体重试。'))
    }
  }

  /**
   * Single-flight refresh, triggered when the access token is inside the refresh skew window
   * (or forced). A failed refresh clears the credential record and surfaces OIDC_REFRESH_FAILED.
   */
  async ensureFreshAccessToken(options: { force?: boolean } = {}): Promise<boolean> {
    await this.ready()
    if (this.phase !== 'authenticated' || !this.session) return false
    const skew = this.config.oidcRefreshSkewMs
    if (!options.force && this.session.expiresAt - this.now() > skew) return true
    if (this.refreshInFlight) return this.refreshInFlight
    const current = this.session
    this.refreshInFlight = this.performRefresh(current).finally(() => {
      this.refreshInFlight = undefined
    })
    return this.refreshInFlight
  }

  private async expireSession(code: string, message: string): Promise<void> {
    this.session = undefined
    this.setError(code, message, false)
    try {
      await this.credentials.clearOidcSession()
    } catch (error) {
      // Best effort: the in-memory session is already gone even if the credential store is unavailable.
      void error
    }
  }

  private async performRefresh(current: StoredOidcSession): Promise<boolean> {
    if (!current.refreshToken) {
      await this.expireSession('OIDC_SESSION_EXPIRED', '登录已过期，请重新登录。')
      return false
    }
    let refreshed: OidcTokenResponse
    try {
      refreshed = await this.library.refreshAccessToken(current.refreshToken)
    } catch (error) {
      void error
      await this.expireSession('OIDC_REFRESH_FAILED', '登录已过期，请重新登录。')
      return false
    }
    if (this.phase !== 'authenticated' || this.session !== current) {
      // Logged out (or replaced) while refresh was in flight; never resurrect the session.
      return this.phase === 'authenticated'
    }
    const identity = refreshed.claims ? buildOidcUser(refreshed.claims) : undefined
    const nowMs = this.now()
    const next = {
      issuer: current.issuer,
      clientId: current.clientId,
      subject: identity?.subject ?? current.subject,
      user: identity?.user ?? current.user,
      accessToken: refreshed.accessToken,
      ...((refreshed.refreshToken ?? current.refreshToken)
        ? { refreshToken: refreshed.refreshToken ?? current.refreshToken }
        : {}),
      ...((refreshed.idToken ?? current.idToken) ? { idToken: refreshed.idToken ?? current.idToken } : {}),
      expiresAt: nowMs + Math.max(0, refreshed.expiresInSeconds ?? 300) * 1000,
      updatedAt: new Date(nowMs).toISOString(),
    }
    try {
      this.session = await this.credentials.writeOidcSession(next)
    } catch (error) {
      void error
      await this.expireSession('OIDC_STORAGE_FAILED', '无法保存登录状态，请重新登录。')
      return false
    }
    return true
  }

  /** Fire-and-forget refresh trigger used whenever a snapshot is assembled. */
  refreshIfNeeded(): void {
    if (this.phase !== 'authenticated' || !this.session) return
    if (this.session.expiresAt - this.now() > this.config.oidcRefreshSkewMs) return
    void this.ensureFreshAccessToken()
  }

  /**
   * Logout: cancel any pending flow, best-effort revoke the refresh token, clear the credential record,
   * return to unauthenticated, then (system browser mode) open the RP-initiated end-session URL.
   */
  async logout(): Promise<{ oidcLoggedOut: true }> {
    await this.ready()
    const pending = this.pending
    if (pending) await this.failPending(pending, 'OIDC_CANCELLED', '登录已取消，可随时重新登录。', true)
    const session = this.session
    let endSessionUrl: string | undefined
    if (session) {
      if (session.refreshToken) {
        try {
          await this.library.revokeRefreshToken(session.refreshToken)
        } catch (error) {
          // Local logout must still complete if revocation is offline or unsupported.
          void error
        }
      }
      try {
        endSessionUrl = await this.library.buildEndSessionUrl(
          session.idToken ? { idToken: session.idToken } : {},
        )
      } catch (error) {
        void error
        endSessionUrl = undefined
      }
    }
    try {
      await this.credentials.clearOidcSession()
    } catch (error) {
      void error
    }
    this.session = undefined
    this.phase = 'unauthenticated'
    this.error = undefined
    if (endSessionUrl && this.config.oidcBrowser === 'system') {
      try {
        this.openBrowser(endSessionUrl)
      } catch (error) {
        void error
      }
    }
    return { oidcLoggedOut: true }
  }

  /** Releases the loopback server and timers; safe to call multiple times. */
  dispose(): void {
    this.disposed = true
    const pending = this.pending
    this.pending = undefined
    if (pending) {
      pending.released = true
      if (pending.timer) clearTimeout(pending.timer)
      try {
        pending.server.close()
        pending.server.closeAllConnections()
      } catch (error) {
        void error
      }
    }
    this.refreshInFlight = undefined
    this.session = undefined
    this.phase = 'unauthenticated'
    this.error = undefined
  }
}

export type { AccountOidcState, AccountOidcUser }
