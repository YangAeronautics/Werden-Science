export type PluginMarketStatus = 'not-installed' | 'configuring' | 'ready' | 'not-ready'
export type PluginMarketLabel = '未安装' | '配置中' | '已就绪' | '未就绪'

export type PluginInstallTicket = {
  id: string
  version: string
  sha256: string
  runtime: 'dsh-bundle'
  packageName: string
  spec: string
  tools: string[]
  permissions: { network: 'none' | 'allowlist' | 'unrestricted'; subprocess: boolean; credentials: string[] }
}

export type PluginMarketRecord = {
  id: string
  version: string
  sha256: string
  runtime: 'dsh-bundle'
  packageName: string
  spec: string
  tools: string[]
  permissions: PluginInstallTicket['permissions']
  status: PluginMarketStatus
  label: PluginMarketLabel
  degraded: boolean
  reason: string | null
  needsRestart: boolean
  assembled: boolean
  application: string | null
  updatedAt: number
}

export type PluginMarketStateFile = {
  schemaVersion: 1
  plugins: Record<string, PluginMarketRecord>
}

export type PluginMarketStatusView = {
  items: PluginMarketRecord[]
  degraded: boolean
  reason: string | null
}

export type PluginMarketSettingsView = PluginMarketRecord & {
  host: {
    pluginManager: boolean
    inspect: boolean
    installBundle: boolean
    listBundles: boolean
    listPlugins: boolean
    removeBundle: boolean
    setBundleEnabled: boolean
    setPluginEnabled: boolean
  }
  uninstallAvailable: boolean
  notes: string[]
}

export const STATUS_LABEL: Record<PluginMarketStatus, PluginMarketLabel> = {
  'not-installed': '未安装',
  configuring: '配置中',
  ready: '已就绪',
  'not-ready': '未就绪',
}
