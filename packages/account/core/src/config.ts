import Schema from '@deepseek-ai/schemastery'

export interface AccountConfig {
  /** Enable the optional research account service. */
  enabled: boolean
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
  /**
   * Whether public self-registration is actually enabled in the IdP. Controls both the login/register copy and the
   * 「注册科研账号」 entry (which starts the host `oidc/register` PKCE flow). The production realm has
   * `registrationAllowed=true` with email verification, so this defaults to true; set false to hide the entry.
   */
  oidcRegistrationEnabled: boolean
  /**
   * Internal registration endpoint base (Keycloak `/protocol/openid-connect/registrations`). It is NOT a clickable
   * URL: the host appends fresh PKCE/state/nonce/redirect_uri parameters on every `beginRegistration()` call.
   * An empty string derives the endpoint from `oidcIssuer`. Entry visibility is controlled by `oidcRegistrationEnabled`.
   */
  oidcRegistrationUrl: string
  /** Reserved switch for phone-code registration/login; false keeps the UI entry hidden. */
  oidcPhoneVerificationEnabled: boolean
  /** How long a started browser login stays pending before it fails with OIDC_TIMEOUT (ms). */
  oidcLoginTimeoutMs: number
  /** `system` opens the authorization URL in the OS browser; `none` leaves it pending (tests / manual fallback via authorizationUrl). */
  oidcBrowser: 'system' | 'none'
  /** Refresh the access token this many milliseconds before it expires (ms). */
  oidcRefreshSkewMs: number
}

export const DEFAULT_ACCOUNT_CONFIG: Readonly<AccountConfig> = Object.freeze({
  enabled: true,
  oidcEnabled: true,
  oidcIssuer: 'https://accounts.werdenai.com/realms/werden',
  oidcClientId: 'dsh-web',
  oidcCallbackPort: 43_120,
  oidcCallbackPath: '/oidc/callback',
  oidcScope: 'openid profile email',
  oidcAccountConsoleUrl: 'https://accounts.werdenai.com/realms/werden/account/',
  // The production realm has registrationAllowed=true (email + verification link), so registration is live.
  oidcRegistrationEnabled: true,
  // Keycloak's standard registrations endpoint (endpoint base only; PKCE parameters are appended per request).
  // Empty string derives it from oidcIssuer.
  oidcRegistrationUrl: 'https://accounts.werdenai.com/realms/werden/protocol/openid-connect/registrations',
  oidcPhoneVerificationEnabled: false,
  oidcLoginTimeoutMs: 5 * 60 * 1_000,
  oidcBrowser: 'system',
  oidcRefreshSkewMs: 60_000,
})

export const Config: Schema<AccountConfig> = Schema.object({
  enabled: Schema.boolean()
    .default(DEFAULT_ACCOUNT_CONFIG.enabled)
    .description('Enable the optional research account service.'),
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
    .description('Whether public self-registration is live in the IdP (registrationAllowed + email verification). Controls the login/register copy and the 「注册科研账号」 entry; defaults to true for the production realm.'),
  oidcRegistrationUrl: Schema.string()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcRegistrationUrl)
    .description('Internal registration endpoint base (Keycloak /protocol/openid-connect/registrations); the host appends fresh PKCE/state/nonce parameters per request. Never exposed as a clickable URL; empty string derives it from oidcIssuer.'),
  oidcPhoneVerificationEnabled: Schema.boolean()
    .default(DEFAULT_ACCOUNT_CONFIG.oidcPhoneVerificationEnabled)
    .description('Reserved switch for phone-code registration/login; false hides the entry, true renders it disabled until implemented.'),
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
    oidcEnabled: input?.oidcEnabled ?? DEFAULT_ACCOUNT_CONFIG.oidcEnabled,
    oidcIssuer: normalizeBaseUrl(input?.oidcIssuer ?? DEFAULT_ACCOUNT_CONFIG.oidcIssuer),
    oidcClientId: (input?.oidcClientId ?? DEFAULT_ACCOUNT_CONFIG.oidcClientId).trim() || DEFAULT_ACCOUNT_CONFIG.oidcClientId,
    oidcCallbackPort: callbackPort,
    oidcCallbackPath: rawPath,
    oidcScope: (input?.oidcScope ?? DEFAULT_ACCOUNT_CONFIG.oidcScope).trim() || DEFAULT_ACCOUNT_CONFIG.oidcScope,
    oidcAccountConsoleUrl: normalizeBaseUrl(input?.oidcAccountConsoleUrl ?? DEFAULT_ACCOUNT_CONFIG.oidcAccountConsoleUrl),
    oidcRegistrationEnabled: input?.oidcRegistrationEnabled ?? DEFAULT_ACCOUNT_CONFIG.oidcRegistrationEnabled,
    oidcRegistrationUrl: normalizeBaseUrl(input?.oidcRegistrationUrl ?? DEFAULT_ACCOUNT_CONFIG.oidcRegistrationUrl),
    oidcPhoneVerificationEnabled: input?.oidcPhoneVerificationEnabled ?? DEFAULT_ACCOUNT_CONFIG.oidcPhoneVerificationEnabled,
    oidcLoginTimeoutMs: input?.oidcLoginTimeoutMs ?? DEFAULT_ACCOUNT_CONFIG.oidcLoginTimeoutMs,
    oidcBrowser: input?.oidcBrowser === 'none' ? 'none' : 'system',
    oidcRefreshSkewMs: input?.oidcRefreshSkewMs ?? DEFAULT_ACCOUNT_CONFIG.oidcRefreshSkewMs,
  }
  return merged
}
