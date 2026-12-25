import Schema from '@deepseek-ai/schemastery'

/**
 * Host bridge configuration. Every field has a safe default; credentials are
 * referenced by env-style names and resolved through the host credential
 * service (`ctx.credentials`), never read from this config object.
 */
export interface ForumConfig {
  /** Enable the owner-only /werden/api/forum/* host bridge. */
  enabled: boolean
  /** Flarum site origin (HTTPS). Defaults to the production community host. */
  flarumBaseUrl: string
  /** Per-request upstream timeout in milliseconds. */
  requestTimeoutMs: number
  /** Client-side write cooldown matching Flarum's default PostCreationThrottler (10s). */
  defaultWriteCooldownMs: number
  /** Host credential reference holding the unified-account (Keycloak) access token. */
  keycloakTokenRef: string
  /** Host credential reference holding the scoped Flarum API token written by this bridge. */
  flarumTokenRef: string
  /** Host credential reference holding the cached, non-secret user DTO. */
  sessionUserRef: string
}

export const DEFAULT_FORUM_CONFIG: Readonly<ForumConfig> = Object.freeze({
  enabled: true,
  flarumBaseUrl: 'https://community.werdenai.com',
  requestTimeoutMs: 20_000,
  defaultWriteCooldownMs: 10_000,
  keycloakTokenRef: 'FORUM_KEYCLOAK_ACCESS_TOKEN',
  flarumTokenRef: 'FORUM_FLARUM_TOKEN',
  sessionUserRef: 'FORUM_SESSION_USER',
})

export const Config: Schema<ForumConfig> = Schema.object({
  enabled: Schema.boolean()
    .default(DEFAULT_FORUM_CONFIG.enabled)
    .description('Register the owner-only /werden/api/forum/* host bridge.'),
  flarumBaseUrl: Schema.string()
    .default(DEFAULT_FORUM_CONFIG.flarumBaseUrl)
    .description('Flarum site origin used by the host bridge (for example https://community.werdenai.com).'),
  requestTimeoutMs: Schema.number()
    .min(1_000)
    .max(120_000)
    .default(DEFAULT_FORUM_CONFIG.requestTimeoutMs)
    .description('Per-request upstream timeout in milliseconds.'),
  defaultWriteCooldownMs: Schema.number()
    .min(0)
    .max(120_000)
    .default(DEFAULT_FORUM_CONFIG.defaultWriteCooldownMs)
    .description('Minimum interval between write attempts (Flarum default post-creation throttle is 10s).'),
  keycloakTokenRef: Schema.string()
    .default(DEFAULT_FORUM_CONFIG.keycloakTokenRef)
    .description('Host credential reference for the unified-account access token (held by the DSH OIDC client).'),
  flarumTokenRef: Schema.string()
    .default(DEFAULT_FORUM_CONFIG.flarumTokenRef)
    .description('Host credential reference where the bridge stores the scoped Flarum API token.'),
  sessionUserRef: Schema.string()
    .default(DEFAULT_FORUM_CONFIG.sessionUserRef)
    .description('Host credential reference for the cached non-secret forum user DTO.'),
})

const ENV_REF_RE = /^[A-Z][A-Z0-9_]{2,63}$/

/**
 * Validate and complete a partial plugin config. Throws on invalid values so a
 * misconfigured plugin fails loudly at activation instead of at request time.
 */
export function resolveForumConfig(raw: Partial<ForumConfig> = {}): ForumConfig {
  const merged: ForumConfig = { ...DEFAULT_FORUM_CONFIG, ...raw }

  let baseUrl: URL
  try {
    baseUrl = new URL(merged.flarumBaseUrl)
  } catch {
    throw new Error('werden-forum: flarumBaseUrl must be an absolute URL')
  }
  if (baseUrl.protocol !== 'https:' && baseUrl.protocol !== 'http:') {
    throw new Error('werden-forum: flarumBaseUrl must use http or https')
  }
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('werden-forum: flarumBaseUrl must be a bare origin without credentials, query or fragment')
  }

  for (const key of ['keycloakTokenRef', 'flarumTokenRef', 'sessionUserRef'] as const) {
    if (!ENV_REF_RE.test(merged[key])) {
      throw new Error(`werden-forum: ${key} must be an env-style credential reference (A-Z, 0-9, _)`)
    }
  }
  if (merged.keycloakTokenRef === merged.flarumTokenRef || merged.keycloakTokenRef === merged.sessionUserRef || merged.flarumTokenRef === merged.sessionUserRef) {
    throw new Error('werden-forum: credential references must be distinct')
  }
  if (!Number.isFinite(merged.requestTimeoutMs) || merged.requestTimeoutMs < 1_000 || merged.requestTimeoutMs > 120_000) {
    throw new Error('werden-forum: requestTimeoutMs must be between 1000 and 120000')
  }
  if (!Number.isFinite(merged.defaultWriteCooldownMs) || merged.defaultWriteCooldownMs < 0 || merged.defaultWriteCooldownMs > 120_000) {
    throw new Error('werden-forum: defaultWriteCooldownMs must be between 0 and 120000')
  }

  return {
    ...merged,
    flarumBaseUrl: merged.flarumBaseUrl.replace(/\/+$/, ''),
  }
}
