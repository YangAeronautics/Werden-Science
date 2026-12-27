import type { Context } from '@deepseek-ai/cordis'
import { Config, resolveAccountConfig, type AccountConfig } from './config.ts'
import { registerAccountRoutes } from './routes.ts'
import { WerdenAccountService, type WerdenAccountServiceDeps } from './service.ts'

export * from './config.ts'
export * from './credentials.ts'
export * from './service.ts'
export * from './routes.ts'
export * from './oidc.ts'

export const name = 'werden-account'
export const inject: readonly string[] = []

export interface AccountPluginOptions extends Partial<AccountConfig>, WerdenAccountServiceDeps {}

export function apply(ctx: Context, rawConfig: AccountPluginOptions = {}): void {
  const config = resolveAccountConfig(rawConfig)
  if (!config.enabled) return

  const service = new WerdenAccountService(ctx, config, {
    ...(rawConfig.oidcLibrary ? { oidcLibrary: rawConfig.oidcLibrary } : {}),
    ...(rawConfig.openBrowser ? { openBrowser: rawConfig.openBrowser } : {}),
  })
  ctx.provide('werdenAccount', service)
  ctx.effect(() => () => service.dispose())

  ctx.inject(['webServer' as never, 'connection' as never], subCtx => {
    subCtx.effect(() => registerAccountRoutes(subCtx, service))
  })
}

export { Config }
