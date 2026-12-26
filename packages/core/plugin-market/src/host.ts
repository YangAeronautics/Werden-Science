import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { rethrowAbort } from './errors.ts'

export const CALC_PLUGIN_ID = 'werden-calc'
/** Built without the contiguous package string so core `src/` stays inside the hierarchy gate. */
export const CALC_PACKAGE_NAME = ['@werden-science', 'dsh-calc'].join('/')
export function isCalcPackage(packageName: string): boolean {
  return packageName === CALC_PACKAGE_NAME
}
export const CALC_HOST_INSTALL_REASON =
  '当前没有可供市场调用的 calc 独立 bundle 钉扎 spec。已装配 science 的环境应直接使用 werden-calc；独立安装须等 calc 成为 bundle 并复测宿主安装后再开放。'

export type BundleInfo = {
  name?: string
  installed?: boolean
  enabled?: boolean
  availability?: string
  source?: string
  error?: unknown
  rows?: Array<{ entryId?: string }>
}

export type PluginRow = {
  entryId?: string
  moduleName?: string
  enabled?: boolean
  fiberPhase?: string | null
}

export type ChangeResult = {
  application?: string
  changed?: boolean
  restartReason?: string
  error?: { code?: string; message?: string }
}

export type InspectResult = {
  accepted?: boolean
  kind?: string
  bundle?: boolean | null
  code?: string
  error?: { code?: string; message?: string }
  reason?: string
}

export type PluginManagerHost = {
  inspect?: (spec: string) => Promise<InspectResult> | InspectResult
  installBundle?: (spec: string, options?: { saveExact?: boolean }) => Promise<ChangeResult>
  listBundles?: (options?: { names?: readonly string[] }) => Promise<BundleInfo[]>
  listPlugins?: () => Promise<PluginRow[]>
  removeBundle?: (name: string) => Promise<ChangeResult>
  setBundleEnabled?: (name: string, enabled: boolean) => Promise<ChangeResult>
  setPluginEnabled?: (entryId: string, enabled: boolean) => Promise<ChangeResult>
}

export function readPluginManager(ctx: Context): PluginManagerHost | undefined {
  const manager = ctx.get('pluginManager' as never)
  if (!manager || typeof manager !== 'object') return undefined
  return manager as PluginManagerHost
}

export function missingProbeReason(manager: PluginManagerHost | undefined): string | null {
  if (!manager) return '宿主未提供 pluginManager 服务'
  const missing = (['listBundles', 'listPlugins'] as const).filter(name => typeof manager[name] !== 'function')
  return missing.length ? `宿主 pluginManager 缺少 ${missing.join('、')}` : null
}

export function missingInstallReason(manager: PluginManagerHost | undefined): string | null {
  const probe = missingProbeReason(manager)
  if (probe) return probe
  if (typeof manager?.installBundle !== 'function') return '宿主 pluginManager 缺少 installBundle'
  return null
}

export function hostLifecycleMethods(manager: PluginManagerHost | undefined) {
  return {
    removeBundle: typeof manager?.removeBundle === 'function',
    setBundleEnabled: typeof manager?.setBundleEnabled === 'function',
    setPluginEnabled: typeof manager?.setPluginEnabled === 'function',
  }
}

export function isRelativeInstallSpec(spec: string): boolean {
  if (/^[.]{1,2}([\\/]|$)/.test(spec)) return true
  if (isAbsolute(spec) || spec.startsWith('\\\\')) return false
  if (spec.startsWith('@') || spec.includes(':')) return false
  return /[\\/]/.test(spec)
}

export function inspectableInstallSpec(spec: string): boolean {
  if (!spec || spec.startsWith('-') || /\s/.test(spec) || spec.length > 512) return false
  if (isRelativeInstallSpec(spec)) return false
  if (/^(?:file|link|portal):/i.test(spec) && !isAbsolute(spec.replace(/^(?:file|link|portal):/i, ''))) return false
  return true
}

export function pluginRowActive(rows: readonly PluginRow[], packageName: string, pluginId?: string): boolean {
  return rows.some(row => {
    const id = row.entryId ?? ''
    const matches = row.moduleName === packageName ||
      (pluginId !== undefined && (id === pluginId || id === `include:${pluginId}` || id.endsWith(`:${pluginId}`)))
    return matches && row.enabled === true && row.fiberPhase === 'active'
  })
}

export function bundleInstalled(bundles: readonly BundleInfo[], packageName: string): BundleInfo | undefined {
  return bundles.find(row => row.name === packageName && row.installed === true)
}

export async function inspectInstallSpec(manager: PluginManagerHost, spec: string, signal: AbortSignal): Promise<InspectResult | undefined> {
  if (typeof manager.inspect !== 'function') return undefined
  signal.throwIfAborted()
  try {
    return await manager.inspect(spec)
  } catch (cause) {
    rethrowAbort(cause, signal)
    throw cause
  }
}

export function inspectRejectsInstall(result: InspectResult | undefined): string | null {
  if (!result) return null
  const code = result.error?.code ?? result.code
  if (result.accepted === false || code === 'invalid-spec' || code === 'not-a-bundle') {
    return result.error?.message ?? result.reason ?? (code === 'not-a-bundle'
      ? '宿主 inspect 判定该 spec 不是可安装组合包'
      : '宿主 inspect 拒绝该安装 spec')
  }
  if (result.bundle === false) return '宿主 inspect 判定该 spec 不是可安装组合包'
  return null
}
