import Schema from '@deepseek-ai/schemastery'

export const DEFAULT_CLOUD_PROVIDER_ID = 'werden-cloud'
export const DEFAULT_CLOUD_PROVIDER_NAME = 'Werden 云模型'

export interface AccountConfig {
  /** Enable registering the `werden-cloud` provider on `ctx.llm`. */
  enabled: boolean
  /** Control-plane base URL (e.g. `https://api.example.com`). Empty string keeps cloud login honestly unconfigured. */
  apiBaseUrl: string
  /** Optional inference gateway base URL; defaults to `apiBaseUrl` when empty. */
  gatewayBaseUrl: string
  /** DSH provider route id exposed in `ctx.llm` and model pickers. */
  providerId: string
  /** Human-readable provider display name. */
  providerName: string
  /** Renew the 30-minute short-lived gateway token when remaining lifetime drops below this threshold (ms). */
  renewBeforeMs: number
  /** In-memory TTL for `/api/v1/models` catalog responses (ms). */
  catalogTtlMs: number
  /** Timeout for control-plane HTTP requests (ms). */
  requestTimeoutMs: number
  /** Enable the standard OIDC Authorization Code + PKCE account client. */
  oidcEnabled: boolean
  /** Keycloak realm issuer URL (discovery `/.well-known/openid-configuration` is resolved from it). */
  oidcIssuer: string
  /** Public OIDC client id registered for this host (dsh-web / dsh-desktop). */
  oidcClientId: string
  /** Fixed loopback callback port (must match the client redirect URI in Keycloak; dsh-web=43120, dsh-desktop=43121). */
  oidcCallbackPort: number
  /** Loopback callback path. */
  oidcCallbackPath: string
  /** Requested OIDC scopes. */
  oidcScope: string
  /** Keycloak account console URL opened by 「管理科研账号（账户控制台）↗」. */
  oidcAccountConsoleUrl: string
  /** Whether public self-registration is actually enabled in the IdP; defaults to false so the UI never promises it. */
  oidcRegistrationEnabled: boolean
  /** How long a started browser login stays pending before it fails with OIDC_TIMEOUT (ms). */
  oidcLoginTimeoutMs: number
  /** `system` opens the authorization URL in the OS browser; `none` leaves it pending (tests / manual fallback via authorizationUrl). */
  oidcBrowser: 'system' | 'none'
  /** Refresh the access token this many milliseconds before it expires (ms). */
  oidcRefreshSkewMs: number
}

export const DEFAULT_ACCOUNT_CONFIG: Readonly<AccountConfig> = Object.freeze({
  enabled: true,
  apiBaseUrl: '',
  gatewayBaseUrl: '',
  providerId: DEFAULT_CLOUD_PROVIDER_ID,
  providerName: DEFAULT_CLOUD_PROVIDER_NAME,
  renewBeforeMs: 5 * 60 * 1_000,
  catalogTtlMs: 5 * 60 * 1_000,
  requestTimeoutMs: 15_000,
  oidcEnabled: true,
  oidcIssuer: 'https://accounts.werdenai.com/realms/werden',
  oidcClientId: 'dsh-web',
  oidcCallbackPort: 43_120,
  oidcCallbackPath: '/oidc/callback',
  oidcScope: 'openid profile email',
  oidcAccountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
  oidcRegistrationEnabled: false,
  oidcLoginTimeoutMs: 5 * 60 * 1_000,
  oidcBrowser: 'system',
  oidcRefreshSkewMs: 60_000,
})

export const Config: Schema<AccountConfig> = Schema.object({
  enabled: Schema.boolean()
    .default(DEFAULT_ACCOUNT_CONFIG.enabled)
    .description('Enable the optional account service and model provider registration.'),
  apiBaseUrl: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.apiBaseUrl)
    .description('Optional control-plane HTTPS origin (for example https://api.example.com). Empty disables remote calls.'),
  gatewayBaseUrl: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.gatewayBaseUrl)
    .description('Optional inference gateway HTTPS origin; defaults to apiBaseUrl when omitted.'),
  providerId: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.providerId)
    .description('Registered DSH LLM provider route key (default: werden-cloud).'),
  providerName: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.providerName)
    .description('Human-readable provider label displayed in model selectors.'),
  renewBeforeMs: Schema.number()
    .min(30_000)
    .max(15 * 60 * 1_000)
    .default(DEFAULT_ACCOUNT_CONFIG.renewBeforeMs)
    .description('Renew short-lived gateway tokens this many milliseconds before expiry.'),
  catalogTtlMs: Schema.number()
    .min(5_000)
    .max(60 * 60 * 1_000)
    .default(DEFAULT_ACCOUNT_CONFIG.catalogTtlMs)
    .description('Cache TTL for remote model catalog metadata in milliseconds.'),
  requestTimeoutMs: Schema.number()
    .min(1_000)
    .max(120_000)
    .default(DEFAULT_ACCOUNT_CONFIG.requestTimeoutMs)
    .description('Timeout for account control-plane HTTP requests in milliseconds.'),
  oidcEnabled: Schema.boolean()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcEnabled)
    .description('Enable the standard OIDC Authorization Code + PKCE account client.'),
  oidcIssuer: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcIssuer)
    .description('OIDC issuer (Keycloak realm URL) used for discovery.'),
  oidcClientId: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcClientId)
    .description('Public OIDC client id for this host (dsh-web or dsh-desktop).'),
  oidcCallbackPort: Schema.number()
    .min(1)
    .max(65_535)
    .default(DEFAULT_ACCOUNT_CONFIG.oidcCallbackPort)
    .description('Fixed loopback callback port; must match the registered redirect URI.'),
  oidcCallbackPath: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcCallbackPath)
    .description('Loopback callback path (default: /oidc/callback).'),
  oidcScope: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcScope)
    .description('OIDC scopes requested during login.'),
  oidcAccountConsoleUrl: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcAccountConsoleUrl)
    .description('Keycloak account console URL for 「管理科研账号（账户控制台）↗」.'),
  oidcRegistrationEnabled: Schema.boolean()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcRegistrationEnabled)
    .description('Whether public self-registration is enabled in Keycloak (registrationAllowed + SMTP). Defaults to false; only flip to true when registration is actually live.'),
  oidcLoginTimeoutMs: Schema.number()
    .min(10_000)
    .max(30 * 60 * 1_000)
    .default(DEFAULT_ACCOUNT_CONFIG.oidcLoginTimeoutMs)
    .description('Pending browser login timeout in milliseconds.'),
  oidcBrowser: Schema.union(['system', 'none'] as const)
    .default(DEFAULT_ACCOUNT_CONFIG.oidcBrowser)
    .description('How the authorization URL is opened: system browser or none (tests/manual).'),
  oidcRefreshSkewMs: Schema.number()
    .min(0)
    .max(10 * 60 * 1_000)
    .default(DEFAULT_ACCOUNT_CONFIG.oidcRefreshSkewMs)
    .description('Refresh access tokens this many milliseconds before expiry.'),
})

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (trimmed.length === 0) return ''
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch (cause) {
    throw new TypeError(`Invalid account URL "${trimmed}"`, { cause })
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TypeError(`Unsupported account URL protocol "${parsed.protocol}"`)
  }
  return trimmed
}

export function resolveAccountConfig(input?: Partial<AccountConfig>): AccountConfig {
  const callbackPort = input?.oidcCallbackPort ?? DEFAULT_ACCOUNT_CONFIG.oidcCallbackPort
  if (!Number.isInteger(callbackPort) || callbackPort < 1 || callbackPort > 65_535) {
    throw new TypeError(`Invalid OIDC callback port "${String(callbackPort)}"`)
  }
  const rawPath = (input?.oidcCallbackPath ?? DEFAULT_ACCOUNT_CONFIG.oidcCallbackPath).trim() || DEFAULT_ACCOUNT_CONFIG.oidcCallbackPath
  if (!rawPath.startsWith('/') || rawPath.includes('?') || rawPath.includes('#')) {
    throw new TypeError(`Invalid OIDC callback path "${rawPath}"`)
  }
  const merged: AccountConfig = {
    enabled: input?.enabled ?? DEFAULT_ACCOUNT_CONFIG.enabled,
    apiBaseUrl: normalizeBaseUrl(input?.apiBaseUrl ?? DEFAULT_ACCOUNT_CONFIG.apiBaseUrl),
    gatewayBaseUrl: normalizeBaseUrl(input?.gatewayBaseUrl ?? DEFAULT_ACCOUNT_CONFIG.gatewayBaseUrl),
    providerId: (input?.providerId ?? DEFAULT_ACCOUNT_CONFIG.providerId).trim() || DEFAULT_CLOUD_PROVIDER_ID,
    providerName: (input?.providerName ?? DEFAULT_ACCOUNT_CONFIG.providerName).trim() || DEFAULT_CLOUD_PROVIDER_NAME,
    renewBeforeMs: input?.renewBeforeMs ?? DEFAULT_ACCOUNT_CONFIG.renewBeforeMs,
    catalogTtlMs: input?.catalogTtlMs ?? DEFAULT_ACCOUNT_CONFIG.catalogTtlMs,
    requestTimeoutMs: input?.requestTimeoutMs ?? DEFAULT_ACCOUNT_CONFIG.requestTimeoutMs,
    oidcEnabled: input?.oidcEnabled ?? DEFAULT_ACCOUNT_CONFIG.oidcEnabled,
    oidcIssuer: normalizeBaseUrl(input?.oidcIssuer ?? DEFAULT_ACCOUNT_CONFIG.oidcIssuer),
    oidcClientId: (input?.oidcClientId ?? DEFAULT_ACCOUNT_CONFIG.oidcClientId).trim() || DEFAULT_ACCOUNT_CONFIG.oidcClientId,
    oidcCallbackPort: callbackPort,
    oidcCallbackPath: rawPath,
    oidcScope: (input?.oidcScope ?? DEFAULT_ACCOUNT_CONFIG.oidcScope).trim() || DEFAULT_ACCOUNT_CONFIG.oidcScope,
    oidcAccountConsoleUrl: normalizeBaseUrl(input?.oidcAccountConsoleUrl ?? DEFAULT_ACCOUNT_CONFIG.oidcAccountConsoleUrl),
    oidcRegistrationEnabled: input?.oidcRegistrationEnabled ?? DEFAULT_ACCOUNT_CONFIG.oidcRegistrationEnabled,
    oidcLoginTimeoutMs: input?.oidcLoginTimeoutMs ?? DEFAULT_ACCOUNT_CONFIG.oidcLoginTimeoutMs,
    oidcBrowser: input?.oidcBrowser === 'none' ? 'none' : 'system',
    oidcRefreshSkewMs: input?.oidcRefreshSkewMs ?? DEFAULT_ACCOUNT_CONFIG.oidcRefreshSkewMs,
  }
  return merged
}
