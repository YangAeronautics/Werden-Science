import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { LlmError } from '@deepseek-ai/dsh-llm'
import {
  computeMicroCnyCost,
  type AccountCostQuoteResult,
  type AccountModelCatalogItem,
  type AccountModelCatalogResponse,
  type AccountOidcState,
  type AccountOrgSummary,
  type AccountPaymentCapabilities,
  type AccountRedeemResult,
  type AccountSnapshotSummary,
  type AccountUsageInput,
  type AccountUserSummary,
  type AccountWalletSummary,
} from '@werden-science/dsh-contracts'
import { DEFAULT_CLOUD_MODEL_CATALOG } from './catalog-defaults.ts'
import { resolveAccountConfig, type AccountConfig } from './config.ts'
import {
  AccountCredentialStore,
  generateDeviceIdHash,
  type StoredAccountSession,
  type StoredGatewayToken,
} from './credentials.ts'
import { OidcAccountClient, type OidcClientLibrary } from './oidc.ts'

export class AccountError extends HarnessError {
  constructor(
    readonly status: number,
    code: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, code, { cause })
    this.name = 'AccountError'
  }
}

export interface RegisterAccountInput {
  readonly email: string
  readonly username: string
  readonly password: string
  readonly inviteCode?: string
}

export interface LoginAccountInput {
  readonly email: string
  readonly password: string
}

export interface GatewayAuthResolution {
  readonly bearerToken: string
  readonly orgId?: string
  readonly source: 'session-gateway-token' | 'api-key'
}

export interface WerdenAccountServiceDeps {
  readonly fetchImpl?: typeof fetch
  readonly now?: () => Date
  /** Test seams for the OIDC client; production uses openid-client and the OS browser. */
  readonly oidcLibrary?: OidcClientLibrary
  readonly openBrowser?: (url: string) => void
}

interface RemoteMeResponse {
  readonly user: AccountUserSummary
  readonly activeOrg: AccountOrgSummary
  readonly orgs: readonly AccountOrgSummary[]
  readonly wallet: AccountWalletSummary
  readonly usageSyncedAt?: string | null
  readonly paymentCapabilities?: AccountPaymentCapabilities
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function readServerError(payload: unknown, fallback: string): { code: string; message: string } {
  const root = asRecord(payload)
  const err = asRecord(root?.error) ?? root
  const code = typeof err?.code === 'string' && err.code.trim() ? err.code.trim() : 'ACCOUNT_API_FAILED'
  const message = typeof err?.message === 'string' && err.message.trim() ? err.message.trim() : fallback
  return { code, message }
}

const DEFAULT_PAYMENT_CAPABILITIES: AccountPaymentCapabilities = Object.freeze({
  redeemCode: true,
  offlineTransfer: true,
  wechatPay: false,
  alipay: false,
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenAccount: WerdenAccountService
  }
}

export class WerdenAccountService {
  readonly ctx: Context
  readonly config: AccountConfig
  readonly credentials: AccountCredentialStore
  readonly oidc: OidcAccountClient | undefined = undefined
  private readonly fetchImpl: typeof fetch
  private readonly nowFn: () => Date
  private readonly lifetime = new AbortController()

  private cachedProfile: RemoteMeResponse | undefined
  private cachedDegradedReason: string | null = null
  private cachedModels: readonly AccountModelCatalogItem[] | undefined
  private cachedModelsFetchedAt = 0

  constructor(ctx: Context, rawConfig?: Partial<AccountConfig>, deps: WerdenAccountServiceDeps = {}) {
    this.ctx = ctx
    this.config = resolveAccountConfig(rawConfig)
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch
    this.nowFn = deps.now ?? (() => new Date())
    this.credentials = new AccountCredentialStore(
      () => ctx.get('credentials' as never) as CredentialProvider | undefined,
    )
    if (this.config.oidcEnabled) {
      this.oidc = new OidcAccountClient({
        credentials: this.credentials,
        config: this.config,
        ...(deps.oidcLibrary ? { library: deps.oidcLibrary } : {}),
        ...(deps.openBrowser ? { openBrowser: deps.openBrowser } : {}),
        now: () => this.nowFn().getTime(),
      })
    }
  }

  get apiBaseUrl(): string {
    return this.config.apiBaseUrl
  }

  get gatewayBaseUrl(): string {
    return this.config.gatewayBaseUrl || this.config.apiBaseUrl
  }

  get providerId(): string {
    return this.config.providerId
  }

  isConfigured(): boolean {
    return this.config.apiBaseUrl.length > 0
  }

  now(): Date {
    return this.nowFn()
  }

  dispose(): void {
    this.lifetime.abort()
    this.oidc?.dispose()
    this.cachedProfile = undefined
    this.cachedModels = undefined
    this.cachedModelsFetchedAt = 0
  }

  /** Synchronous read-only OIDC state (four states + read-only account summary, no tokens). */
  getOidcState(): AccountOidcState | undefined {
    return this.oidc?.snapshot()
  }

  private requireOidc(): OidcAccountClient {
    if (!this.oidc) {
      throw new AccountError(503, 'OIDC_NOT_CONFIGURED', '当前宿主未启用科研账号 OIDC 登录')
    }
    return this.oidc
  }

  /** Starts (or joins) the loopback Authorization Code + PKCE login; returns the four-state snapshot. */
  async beginOidcLogin(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.beginLogin()
    return this.getSnapshotSummary(this.lifetime.signal)
  }

  /** Cancels a pending browser login (cancelled error state); returns the four-state snapshot. */
  async cancelOidcLogin(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.cancelLogin()
    return this.getSnapshotSummary(this.lifetime.signal)
  }

  /** Forces a single-flight refresh of the stored OIDC tokens (used by tests/ops; UI polls state). */
  async refreshOidcSession(): Promise<AccountSnapshotSummary> {
    const oidc = this.requireOidc()
    await oidc.ensureFreshAccessToken({ force: true })
    return this.getSnapshotSummary(this.lifetime.signal)
  }

  private finalizeSnapshot(base: AccountSnapshotSummary): AccountSnapshotSummary {
    const oidc = this.oidc
    if (!oidc) return base
    oidc.refreshIfNeeded()
    const state = oidc.snapshot()
    if (state.phase === 'authenticated' && state.user) {
      const oidcEmail = state.user.email.trim().toLowerCase()
      const baseEmail = base.user?.email?.trim().toLowerCase() ?? ''
      // Conservative same-subject gate: legacy cloud wallet/orgs are only carried over when the legacy cloud
      // identity's email matches the authenticated OIDC identity; otherwise another identity's wallet/email
      // would appear on the OIDC account screen. (Wallet bound to the OIDC sub itself is a later backend change.)
      const sameSubject =
        (base.status === 'authenticated' || base.status === 'offline_degraded') &&
        oidcEmail.length > 0 &&
        baseEmail === oidcEmail
      const derivedId = state.user.email || state.user.username || 'oidc-account'
      if (sameSubject) {
        const user: AccountUserSummary = {
          id: base.user?.id ?? derivedId,
          email: state.user.email,
          username: state.user.displayName,
          accountTier: base.user?.accountTier ?? 'regular',
          emailVerified: state.user.emailVerified,
        }
        return {
          ...base,
          status: base.status === 'offline_degraded' ? 'offline_degraded' : 'authenticated',
          user,
          oidc: state,
        }
      }
      return {
        status: 'authenticated',
        apiConfigured: base.apiConfigured,
        providerId: base.providerId,
        paymentCapabilities: DEFAULT_PAYMENT_CAPABILITIES,
        user: {
          id: derivedId,
          email: state.user.email,
          username: state.user.displayName,
          accountTier: 'regular',
          emailVerified: state.user.emailVerified,
        },
        oidc: state,
      }
    }
    return { ...base, oidc: state }
  }

  private emitModelsUpdated(): void {
    const emitter = this.ctx as unknown as { emit?: (event: string, ...args: unknown[]) => void }
    emitter.emit?.('llm/models-updated', this.config.providerId)
  }

  private requireApiBaseUrl(): string {
    if (!this.config.apiBaseUrl) {
      throw new AccountError(503, 'ACCOUNT_NOT_CONFIGURED', '尚未配置 Werden 云服务地址（apiBaseUrl）')
    }
    return this.config.apiBaseUrl
  }

  private buildSignal(external?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.config.requestTimeoutMs)
    return external
      ? AbortSignal.any([this.lifetime.signal, timeout, external])
      : AbortSignal.any([this.lifetime.signal, timeout])
  }

  private async requestJson<T>(
    path: string,
    options: {
      method?: 'GET' | 'POST'
      token?: string
      body?: Record<string, unknown>
      signal?: AbortSignal
    } = {},
  ): Promise<T> {
    const base = this.requireApiBaseUrl()
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'

    let response: Response
    try {
      response = await this.fetchImpl(`${base}${path}`, {
        method: options.method ?? 'GET',
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: this.buildSignal(options.signal),
      })
    } catch (cause) {
      if (options.signal?.aborted) throw cause
      throw new AccountError(502, 'ACCOUNT_NETWORK_ERROR', '无法连接 Werden 云服务，请检查网络或服务地址', cause)
    }

    if (response.status === 204 || response.status === 201) {
      const text = await response.text()
      if (!text.trim()) return undefined as T
      try {
        return JSON.parse(text) as T
      } catch (_emptyCreated) {
        return undefined as T
      }
    }

    const raw = await response.text()
    let parsed: unknown
    if (raw.trim().length > 0) {
      try {
        parsed = JSON.parse(raw)
      } catch (_nonJsonResponse) {
        if (!response.ok) {
          throw new AccountError(response.status, 'ACCOUNT_API_FAILED', `云服务返回异常 (${response.status})`)
        }
        throw new AccountError(502, 'ACCOUNT_INVALID_RESPONSE', '云服务响应不是有效 JSON')
      }
    }

    if (!response.ok) {
      const err = readServerError(parsed, `云服务请求失败 (HTTP ${response.status})`)
      throw new AccountError(response.status, err.code, err.message)
    }
    return parsed as T
  }

  async register(input: RegisterAccountInput, signal?: AbortSignal): Promise<{ registered: true }> {
    const email = input.email.trim().toLowerCase()
    const username = input.username.trim()
    if (!email || !email.includes('@')) throw new AccountError(400, 'INVALID_ARGS', '请输入有效邮箱地址')
    if (!/^[a-z0-9_]{3,32}$/.test(username)) {
      throw new AccountError(400, 'INVALID_ARGS', '用户名须为 3–32 位小写字母、数字或下划线')
    }
    if (input.password.length < 12) {
      throw new AccountError(400, 'INVALID_ARGS', '密码长度至少为 12 位')
    }
    await this.requestJson<void>('/api/v1/auth/register', {
      method: 'POST',
      body: {
        email,
        username,
        password: input.password,
        ...(input.inviteCode?.trim() ? { inviteCode: input.inviteCode.trim() } : {}),
      },
      ...(signal ? { signal } : {}),
    })
    return { registered: true }
  }

  async login(input: LoginAccountInput, signal?: AbortSignal): Promise<AccountSnapshotSummary> {
    if (!this.credentials.isAvailable()) {
      throw new AccountError(503, 'CREDENTIALS_UNAVAILABLE', 'DSH 凭据服务不可用，无法安全保存登录会话')
    }
    const email = input.email.trim().toLowerCase()
    if (!email || !input.password) {
      throw new AccountError(400, 'INVALID_ARGS', '邮箱和密码不能为空')
    }
    const existing = await this.credentials.readSession()
    const deviceIdHash = existing?.deviceIdHash ?? generateDeviceIdHash()

    const authRes = await this.requestJson<{ token: string; expiresAt?: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: { email, password: input.password, deviceIdHash },
      ...(signal ? { signal } : {}),
    })
    if (typeof authRes?.token !== 'string' || !authRes.token.trim()) {
      throw new AccountError(502, 'ACCOUNT_INVALID_RESPONSE', '云服务登录响应缺少会话令牌')
    }

    const me = await this.requestJson<RemoteMeResponse>('/api/v1/me', {
      method: 'GET',
      token: authRes.token,
      ...(signal ? { signal } : {}),
    })

    await this.credentials.writeSession({
      sessionToken: authRes.token,
      deviceIdHash,
      userId: me.user.id,
      email: me.user.email,
      activeOrgId: me.activeOrg.id,
      apiBaseUrl: this.requireApiBaseUrl(),
      ...(authRes.expiresAt ? { expiresAt: authRes.expiresAt } : {}),
    })
    await this.credentials.clearGatewayToken()
    this.cachedProfile = me
    this.cachedDegradedReason = null
    this.cachedModelsFetchedAt = 0
    this.emitModelsUpdated()
    return this.finalizeSnapshot(this.buildAuthenticatedSnapshot(me))
  }

  /**
   * Dual-revoke logout:
   * 1) Revoke the short-lived gateway token server-side so any copied key dies immediately;
   * 2) Revoke the account session server-side (idempotent);
   * 3) Clear both local DSH credential records even if remote calls fail offline.
   */
  async logout(signal?: AbortSignal): Promise<{ loggedOut: true; gatewayRevoked: boolean; degradedReason?: string; oidcLoggedOut?: boolean }> {
    const session = await this.credentials.readSession()
    let gatewayRevoked = false
    let remoteWarning: string | undefined
    if (session && this.isConfigured()) {
      try {
        const res = await this.requestJson<{ revoked?: boolean }>('/api/v1/me/gateway-token/revoke', {
          method: 'POST',
          token: session.sessionToken,
          body: { orgId: session.activeOrgId },
          ...(signal ? { signal } : {}),
        })
        gatewayRevoked = res?.revoked === true
      } catch (err) {
        gatewayRevoked = false
        remoteWarning = err instanceof Error ? err.message : String(err)
      }
      try {
        await this.requestJson<void>('/api/v1/auth/logout', {
          method: 'POST',
          token: session.sessionToken,
          ...(signal ? { signal } : {}),
        })
      } catch (err) {
        remoteWarning = remoteWarning ?? (err instanceof Error ? err.message : String(err))
      }
    }
    await this.credentials.clearAll()
    this.cachedProfile = undefined
    this.cachedDegradedReason = null
    this.cachedModelsFetchedAt = 0
    this.emitModelsUpdated()
    let oidcLoggedOut = false
    if (this.oidc) {
      await this.oidc.logout()
      oidcLoggedOut = true
    }
    return {
      loggedOut: true,
      gatewayRevoked,
      ...(oidcLoggedOut ? { oidcLoggedOut: true } : {}),
      ...(remoteWarning ? { degradedReason: remoteWarning } : {}),
    }
  }

  async refreshProfile(
    options: { freshness?: 'cached' | 'authoritative'; signal?: AbortSignal } = {},
  ): Promise<AccountSnapshotSummary> {
    await this.oidc?.ready()
    const base = await this.refreshCloudProfile(options)
    return this.finalizeSnapshot(base)
  }

  private async refreshCloudProfile(
    options: { freshness?: 'cached' | 'authoritative'; signal?: AbortSignal } = {},
  ): Promise<AccountSnapshotSummary> {
    if (!this.isConfigured()) {
      return {
        status: 'unauthenticated',
        apiConfigured: false,
        providerId: this.config.providerId,
        paymentCapabilities: DEFAULT_PAYMENT_CAPABILITIES,
        degradedReason: '尚未配置 Werden 云服务地址，当前使用本地/宿主模型',
      }
    }
    const session = await this.credentials.readSession()
    if (!session) {
      this.cachedProfile = undefined
      return {
        status: 'unauthenticated',
        apiConfigured: true,
        providerId: this.config.providerId,
        paymentCapabilities: DEFAULT_PAYMENT_CAPABILITIES,
      }
    }
    const query = options.freshness === 'authoritative' ? '?freshness=authoritative' : ''
    try {
      const me = await this.requestJson<RemoteMeResponse>(`/api/v1/me${query}`, {
        method: 'GET',
        token: session.sessionToken,
        ...(options.signal ? { signal: options.signal } : {}),
      })
      this.cachedProfile = me
      this.cachedDegradedReason = null
      if (options.freshness === 'authoritative') {
        this.cachedModelsFetchedAt = 0
        this.emitModelsUpdated()
      }
      return this.buildAuthenticatedSnapshot(me, session.activeOrgId)
    } catch (error) {
      if (error instanceof AccountError && error.status === 401) {
        await this.credentials.clearAll()
        this.cachedProfile = undefined
        this.emitModelsUpdated()
        return {
          status: 'unauthenticated',
          apiConfigured: true,
          providerId: this.config.providerId,
          paymentCapabilities: DEFAULT_PAYMENT_CAPABILITIES,
          degradedReason: '登录会话已失效，请重新登录',
        }
      }
      const reason = error instanceof Error ? error.message : String(error)
      this.cachedDegradedReason = reason
      if (this.cachedProfile) {
        return {
          ...this.buildAuthenticatedSnapshot(this.cachedProfile, session.activeOrgId),
          status: 'offline_degraded',
          degradedReason: reason,
        }
      }
      return {
        status: 'offline_degraded',
        apiConfigured: true,
        providerId: this.config.providerId,
        user: {
          id: session.userId,
          email: session.email,
          username: null,
          accountTier: 'regular',
          emailVerified: true,
        },
        degradedReason: reason,
      }
    }
  }

  async getSnapshotSummary(signal?: AbortSignal): Promise<AccountSnapshotSummary> {
    await this.oidc?.ready()
    const base = await this.getCloudSnapshotSummary(signal)
    return this.finalizeSnapshot(base)
  }

  private async getCloudSnapshotSummary(signal?: AbortSignal): Promise<AccountSnapshotSummary> {
    if (!this.isConfigured()) {
      return {
        status: 'unauthenticated',
        apiConfigured: false,
        providerId: this.config.providerId,
        paymentCapabilities: DEFAULT_PAYMENT_CAPABILITIES,
        degradedReason: '尚未配置 Werden 云服务地址，当前使用本地/宿主模型',
      }
    }
    const session = await this.credentials.readSession()
    if (!session) {
      return {
        status: 'unauthenticated',
        apiConfigured: true,
        providerId: this.config.providerId,
        paymentCapabilities: DEFAULT_PAYMENT_CAPABILITIES,
      }
    }
    if (this.cachedProfile) {
      return {
        ...this.buildAuthenticatedSnapshot(this.cachedProfile, session.activeOrgId),
        ...(this.cachedDegradedReason ? { status: 'offline_degraded' as const, degradedReason: this.cachedDegradedReason } : {}),
      }
    }
    return this.refreshCloudProfile({ freshness: 'cached', ...(signal ? { signal } : {}) })
  }

  async switchOrg(orgId: string, signal?: AbortSignal): Promise<AccountSnapshotSummary> {
    const trimmed = orgId.trim()
    if (!trimmed) throw new AccountError(400, 'INVALID_ARGS', 'orgId 不能为空')
    const session = await this.requireSession()
    const profile = this.cachedProfile ?? (await this.requestJson<RemoteMeResponse>('/api/v1/me', {
      method: 'GET',
      token: session.sessionToken,
      ...(signal ? { signal } : {}),
    }))
    if (!profile.orgs.some(o => o.id === trimmed)) {
      throw new AccountError(404, 'ORG_NOT_FOUND', '当前账号不属于目标组织空间')
    }
    await this.credentials.updateActiveOrg(trimmed)
    await this.credentials.clearGatewayToken()
    this.cachedProfile = {
      ...profile,
      activeOrg: profile.orgs.find(o => o.id === trimmed) ?? profile.activeOrg,
    }
    this.emitModelsUpdated()
    return this.finalizeSnapshot(this.buildAuthenticatedSnapshot(this.cachedProfile, trimmed))
  }

  async redeemCode(code: string, signal?: AbortSignal): Promise<AccountRedeemResult> {
    const trimmed = code.trim()
    if (trimmed.length < 4 || trimmed.length > 128) {
      throw new AccountError(400, 'INVALID_ARGS', '请输入有效的充值兑换码')
    }
    const session = await this.requireSession()
    const result = await this.requestJson<AccountRedeemResult>('/api/v1/billing/redeem', {
      method: 'POST',
      token: session.sessionToken,
      body: { code: trimmed, orgId: session.activeOrgId, idempotencyKey: randomUUID() },
      ...(signal ? { signal } : {}),
    })
    if (this.cachedProfile) {
      this.cachedProfile = { ...this.cachedProfile, wallet: result.wallet }
    }
    return result
  }

  async quoteCost(
    model: string,
    usage: AccountUsageInput,
    at?: Date,
    signal?: AbortSignal,
  ): Promise<AccountCostQuoteResult> {
    const session = await this.credentials.readSession()
    if (session && this.isConfigured()) {
      let remoteQuote: AccountCostQuoteResult | undefined
      try {
        remoteQuote = await this.requestJson<AccountCostQuoteResult>('/api/v1/me/cost/quote', {
          method: 'POST',
          token: session.sessionToken,
          body: {
            model,
            usage,
            ...(at ? { at: at.toISOString() } : {}),
          },
          ...(signal ? { signal } : {}),
        })
      } catch (_quoteFallbackToCatalog) {
        remoteQuote = undefined
      }
      if (remoteQuote) return remoteQuote
    }
    const catalog = await this.listCloudModels({ ...(signal ? { signal } : {}) })
    const entry = catalog.find(item => item.id === model)
    if (!entry) {
      throw new AccountError(404, 'UNKNOWN_MODEL', `模型目录中未找到 ${model} 的定价规则`)
    }
    return computeMicroCnyCost(model, entry.pricing, usage, at ?? this.nowFn())
  }

  async listCloudModels(options: { forceRefresh?: boolean; signal?: AbortSignal } = {}): Promise<readonly AccountModelCatalogItem[]> {
    const nowMs = this.nowFn().getTime()
    if (
      !options.forceRefresh &&
      this.cachedModels &&
      nowMs - this.cachedModelsFetchedAt < this.config.catalogTtlMs
    ) {
      return this.cachedModels
    }

    if (this.isConfigured()) {
      try {
        const res = await this.requestJson<AccountModelCatalogResponse>('/api/v1/models', {
          method: 'GET',
          ...(options.signal ? { signal: options.signal } : {}),
        })
        if (Array.isArray(res?.models) && res.models.length > 0) {
          this.cachedModels = res.models
          this.cachedModelsFetchedAt = nowMs
          return res.models
        }
      } catch (_remoteCatalogUnavailable) {
        // Preserve previously fetched catalog or fall back to canonical defaults without crashing model selectors.
        if (this.cachedModels) return this.cachedModels
      }
    }
    return DEFAULT_CLOUD_MODEL_CATALOG
  }

  /**
   * Resolve a valid short-lived gateway token (30m TTL, auto-renewed under DSH cross-process
   * `modifyRecord` mutex) or fall back to `WERDEN_API_KEY` for headless deployments.
   */
  async getValidGatewayToken(
    options: { forceRefresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<GatewayAuthResolution> {
    const session = await this.credentials.readSession()
    if (!session) {
      const apiKey = await this.credentials.resolveFallbackApiKey()
      if (apiKey) {
        return { bearerToken: apiKey, source: 'api-key' }
      }
      throw new LlmError('请先登录 Werden 云账号以使用云端模型服务', 'ACCOUNT_SIGN_IN_REQUIRED')
    }

    if (!this.isConfigured()) {
      throw new LlmError('未配置 Werden 云服务地址，无法签发短期网关令牌', 'INVALID_CONFIG')
    }

    try {
      const grant: StoredGatewayToken = await this.credentials.ensureGatewayToken({
        nowMs: this.nowFn().getTime(),
        renewBeforeMs: this.config.renewBeforeMs,
        orgId: session.activeOrgId,
        ...(options.forceRefresh ? { forceRefresh: true } : {}),
        provision: async () => {
          const res = await this.requestJson<{
            key: string
            tokenName: string
            gatewayTokenId: number
            expiresAt: string
          }>('/api/v1/me/gateway-token', {
            method: 'POST',
            token: session.sessionToken,
            body: { orgId: session.activeOrgId },
            ...(options.signal ? { signal: options.signal } : {}),
          })
          return {
            key: res.key,
            tokenName: res.tokenName,
            gatewayTokenId: res.gatewayTokenId,
            orgId: session.activeOrgId,
            expiresAt: res.expiresAt,
          }
        },
      })
      return {
        bearerToken: grant.key,
        orgId: grant.orgId,
        source: 'session-gateway-token',
      }
    } catch (error) {
      if (error instanceof LlmError) throw error
      if (error instanceof AccountError && error.status === 401) {
        await this.credentials.clearGatewayToken()
        throw new LlmError('Werden 云账号会话已过期，请重新登录', 'ACCOUNT_TOKEN_INVALID', {
          status: 401,
          cause: error,
        })
      }
      if (error instanceof AccountError && error.status === 402) {
        throw new LlmError(error.message, 'ACCOUNT_QUOTA', { status: 402, cause: error })
      }
      throw new LlmError(
        error instanceof Error ? error.message : '获取 Werden 网关令牌失败',
        'TRANSPORT',
        { cause: error },
      )
    }
  }

  private async requireSession(): Promise<StoredAccountSession> {
    const session = await this.credentials.readSession()
    if (!session) {
      throw new AccountError(401, 'ACCOUNT_UNAUTHENTICATED', '请先登录 Werden 云账号')
    }
    return session
  }

  private buildAuthenticatedSnapshot(me: RemoteMeResponse, overrideOrgId?: string): AccountSnapshotSummary {
    const activeOrg =
      (overrideOrgId ? me.orgs.find(o => o.id === overrideOrgId) : undefined) ?? me.activeOrg
    return {
      status: 'authenticated',
      apiConfigured: true,
      providerId: this.config.providerId,
      user: me.user,
      activeOrg,
      orgs: me.orgs,
      wallet: me.wallet,
      usageSyncedAt: me.usageSyncedAt ?? null,
      paymentCapabilities: me.paymentCapabilities ?? DEFAULT_PAYMENT_CAPABILITIES,
      degradedReason: null,
    }
  }
}
