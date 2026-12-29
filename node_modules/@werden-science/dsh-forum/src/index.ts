import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { Config, resolveForumConfig, type ForumConfig } from './config.ts'
import { registerForumRoutes } from './routes.ts'
import { ForumService, type ForumCredentialKey, type ForumCredentialStore, type ForumFetch } from './service.ts'

export * from './config.ts'
export * from './dto.ts'
export * from './errors.ts'
export * from './routes.ts'
export * from './service.ts'
export * from './social-dto.ts'
export * from './social-service.ts'
export { Config }

/** Cordis function-plugin name. */
export const name = 'werden-forum'
/** Credentials must be available before activation; routes attach only when WebServer + connection exist. */
export const inject: readonly string[] = ['credentials']

export interface ForumPluginOptions extends Partial<ForumConfig> {
  /** Test seam only; production uses global fetch. */
  readonly fetchImpl?: ForumFetch
  /** Test seam only; production uses Date.now. */
  readonly now?: () => number
}

/**
 * Host bridge entry: reads the unified-account access token and the scoped
 * Flarum token from `ctx.credentials`, and registers `/werden/api/forum/*`
 * behind the DSH WebServer owner-Peer gate (`auth: 'required'` + owner check).
 */
export function apply(ctx: Context, rawConfig: ForumPluginOptions = {}): void {
  const config = resolveForumConfig(rawConfig)
  if (!config.enabled) return

  const refs: Readonly<Record<ForumCredentialKey, CredentialRef>> = {
    keycloakAccessToken: credentialRef(config.keycloakTokenRef),
    flarumToken: credentialRef(config.flarumTokenRef),
    sessionUser: credentialRef(config.sessionUserRef),
  }
  const credentials: ForumCredentialStore = {
    async get(key) {
      const resolved = await ctx.credentials.resolve(refs[key])
      return resolved?.value ?? null
    },
    async set(key, value) {
      await ctx.credentials.set(refs[key], value)
    },
    async unset(key) {
      await ctx.credentials.unset(refs[key])
    },
  }

  const service = new ForumService({
    flarumBaseUrl: config.flarumBaseUrl,
    credentials,
    timeoutMs: config.requestTimeoutMs,
    defaultWriteCooldownMs: config.defaultWriteCooldownMs,
    ...(rawConfig.fetchImpl === undefined ? {} : { fetchImpl: rawConfig.fetchImpl }),
    ...(rawConfig.now === undefined ? {} : { now: rawConfig.now }),
  })

  ctx.inject(['webServer' as never, 'connection' as never], subCtx => {
    subCtx.effect(() => registerForumRoutes(subCtx, service))
  })
}
