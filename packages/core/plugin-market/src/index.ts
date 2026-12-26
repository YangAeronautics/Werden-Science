import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { PluginMarketService } from './orchestrator.ts'

export { PluginMarketError, type PluginMarketCode } from './errors.ts'
export { PluginMarketService } from './orchestrator.ts'
export type {
  PluginInstallTicket, PluginMarketRecord, PluginMarketSettingsView, PluginMarketStatus, PluginMarketStatusView,
} from './types.ts'
export { CALC_HOST_INSTALL_REASON, CALC_PLUGIN_ID, isCalcPackage } from './host.ts'

export const name = 'werden-plugin-market'
export const inject = ['werdenWorkspace']

export interface Config {
  enabled: boolean
}

export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean().default(true),
})

export function apply(ctx: Context, config: Config): void {
  if (!config.enabled) return
  ctx.plugin(PluginMarketService)
  ctx.effect(() => () => {
    const service = ctx.get('werdenPluginMarket') as PluginMarketService | undefined
    service?.dispose()
  })
}
