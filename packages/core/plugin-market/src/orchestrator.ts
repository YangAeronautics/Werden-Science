import { Service, type Context } from '@deepseek-ai/cordis'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { PluginMarketError, rethrowAbort } from './errors.ts'
import {
  CALC_HOST_INSTALL_REASON, CALC_PLUGIN_ID, isCalcPackage,
  bundleInstalled, hostLifecycleMethods, inspectInstallSpec, inspectRejectsInstall, inspectableInstallSpec,
  missingInstallReason, missingProbeReason, pluginRowActive, readPluginManager,
  type BundleInfo, type ChangeResult, type PluginManagerHost, type PluginRow,
} from './host.ts'
import { readPluginState, writePluginRecord } from './state.ts'
import {
  STATUS_LABEL, type PluginInstallTicket, type PluginMarketRecord, type PluginMarketSettingsView,
  type PluginMarketStatusView,
} from './types.ts'

type HostApplication = 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
function hostApplication(value: string): HostApplication | undefined {
  switch (value) {
    case 'applied':
    case 'restart-required':
    case 'overridden':
    case 'failed':
    case 'cancelled':
      return value
    default:
      return undefined
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context { werdenPluginMarket: PluginMarketService }
}

function recordOf(ticket: PluginInstallTicket, patch: Partial<PluginMarketRecord> & Pick<PluginMarketRecord, 'status'>): PluginMarketRecord {
  return {
    id: ticket.id,
    version: ticket.version,
    sha256: ticket.sha256,
    runtime: ticket.runtime,
    packageName: ticket.packageName,
    spec: ticket.spec,
    tools: [...ticket.tools],
    permissions: { ...ticket.permissions, credentials: [...ticket.permissions.credentials] },
    degraded: patch.degraded ?? patch.status === 'not-ready',
    reason: patch.reason ?? null,
    needsRestart: patch.needsRestart ?? false,
    assembled: patch.assembled ?? false,
    application: patch.application ?? null,
    updatedAt: Date.now(),
    ...patch,
    status: patch.status,
    label: STATUS_LABEL[patch.status],
  }
}

function toolsPresent(ctx: Context, tools: readonly string[]): boolean | undefined {
  const registry = ctx.get('tools' as never) as { get?: (name: string) => unknown } | undefined
  if (!registry || typeof registry.get !== 'function' || tools.length === 0) return undefined
  return tools.every(name => registry.get!(name) !== undefined && registry.get!(name) !== null)
}

export class PluginMarketService extends Service {
  static inject = ['werdenWorkspace']
  private disposed = false

  constructor(ctx: Context) {
    super(ctx, 'werdenPluginMarket')
  }

  dispose(): void {
    this.disposed = true
  }

  private workspace(): WerdenWorkspaceService {
    return this.ctx.werdenWorkspace
  }

  private assertLive(): void {
    if (this.disposed) throw new PluginMarketError('插件市场已卸载', 'PLUGIN_MARKET_DISPOSED')
  }

  private persist(record: PluginMarketRecord): PluginMarketRecord {
    this.assertLive()
    writePluginRecord(this.workspace(), record, () => this.disposed)
    return record
  }

  private async probe(packageName: string, signal: AbortSignal): Promise<{
    manager: PluginManagerHost | undefined
    bundles: BundleInfo[]
    plugins: PluginRow[]
    reason: string | null
  }> {
    const manager = readPluginManager(this.ctx)
    const reason = missingProbeReason(manager)
    if (reason || !manager?.listBundles || !manager.listPlugins) {
      return { manager, bundles: [], plugins: [], reason: reason ?? '宿主 pluginManager 缺少探测方法' }
    }
    signal.throwIfAborted()
    try {
      const [bundles, plugins] = await Promise.all([
        manager.listBundles({ names: [packageName] }),
        manager.listPlugins(),
      ])
      signal.throwIfAborted()
      return { manager, bundles: Array.isArray(bundles) ? bundles : [], plugins: Array.isArray(plugins) ? plugins : [], reason: null }
    } catch (cause) {
      rethrowAbort(cause, signal)
      throw new PluginMarketError('读取宿主插件清单失败', 'PLUGIN_PROBE_FAILED', { cause })
    }
  }

  private assembled(packageName: string, plugins: readonly PluginRow[]): boolean {
    const pluginId = isCalcPackage(packageName) ? CALC_PLUGIN_ID : undefined
    return pluginRowActive(plugins, packageName, pluginId)
  }

  private readyAfterApply(ticket: PluginInstallTicket, plugins: readonly PluginRow[], bundles: readonly BundleInfo[], application: string | undefined): boolean {
    if (application !== 'applied') return false
    if (!this.assembled(ticket.packageName, plugins)) return false
    if (isCalcPackage(ticket.packageName)) return true
    const installed = bundleInstalled(bundles, ticket.packageName)
    if (!installed) return false
    const tools = toolsPresent(this.ctx, ticket.tools)
    return tools !== false
  }

  async confirmInstall(ticket: PluginInstallTicket, signal: AbortSignal): Promise<PluginMarketRecord> {
    this.assertLive()
    signal.throwIfAborted()
    if (!ticket || ticket.runtime !== 'dsh-bundle' || !ticket.id || !ticket.packageName || !ticket.spec) {
      throw new PluginMarketError('确认安装需要已消费的 v2 票据', 'INVALID_ARGS')
    }

    const probed = await this.probe(ticket.packageName, signal)
    if (this.assembled(ticket.packageName, probed.plugins)) {
      return this.persist(recordOf(ticket, {
        status: 'ready', degraded: false, reason: null, assembled: true, application: 'applied',
      }))
    }

    if (isCalcPackage(ticket.packageName)) {
      return this.persist(recordOf(ticket, {
        status: 'not-ready', degraded: true, reason: CALC_HOST_INSTALL_REASON,
      }))
    }

    if (!inspectableInstallSpec(ticket.spec)) {
      return this.persist(recordOf(ticket, {
        status: 'not-ready', degraded: true, reason: '安装 spec 必须是宿主 inspect 能接受的钉扎形态，禁止相对路径',
      }))
    }

    const missing = missingInstallReason(probed.manager)
    if (missing) {
      return this.persist(recordOf(ticket, { status: 'not-ready', degraded: true, reason: missing }))
    }

    const manager = probed.manager!
    try {
      const inspected = await inspectInstallSpec(manager, ticket.spec, signal)
      const rejected = inspectRejectsInstall(inspected)
      if (rejected) {
        return this.persist(recordOf(ticket, { status: 'not-ready', degraded: true, reason: rejected }))
      }
    } catch (cause) {
      rethrowAbort(cause, signal)
      throw new PluginMarketError('宿主 inspect 失败', 'PLUGIN_SPEC_INVALID', { cause })
    }

    if (bundleInstalled(probed.bundles, ticket.packageName)) {
      const active = this.assembled(ticket.packageName, probed.plugins)
      return this.persist(recordOf(ticket, {
        status: active ? 'ready' : 'not-ready',
        degraded: !active,
        reason: active ? null : '插件已安装，但 installBundle 不是更新器；当前插件行未激活',
        application: null,
      }))
    }

    this.persist(recordOf(ticket, { status: 'configuring', degraded: false, reason: '正在安装插件' }))
    let result: ChangeResult
    try {
      signal.throwIfAborted()
      result = await manager.installBundle!(ticket.spec, { saveExact: true })
      signal.throwIfAborted()
    } catch (cause) {
      rethrowAbort(cause, signal)
      const failed = recordOf(ticket, {
        status: 'not-ready', degraded: true, reason: '宿主 installBundle 失败', application: 'failed',
      })
      this.persist(failed)
      throw new PluginMarketError('宿主 installBundle 失败', 'PLUGIN_INSTALL_FAILED', { cause })
    }

    const application = typeof result.application === 'string' ? hostApplication(result.application) : undefined
    if (application === undefined) {
      return this.persist(recordOf(ticket, {
        status: 'not-ready', degraded: true,
        reason: result.application ? `宿主返回未知 application：${result.application}` : '宿主未返回 application',
        application: result.application ?? null,
      }))
    }
    switch (application) {
      case 'restart-required':
        return this.persist(recordOf(ticket, {
          status: 'configuring', degraded: false, reason: '需要重启后才能完成安装',
          needsRestart: true, application,
        }))
      case 'applied': {
        const after = await this.probe(ticket.packageName, signal)
        if (after.reason) {
          return this.persist(recordOf(ticket, { status: 'not-ready', degraded: true, reason: after.reason, application }))
        }
        if (this.readyAfterApply(ticket, after.plugins, after.bundles, application)) {
          return this.persist(recordOf(ticket, { status: 'ready', degraded: false, reason: null, application }))
        }
        return this.persist(recordOf(ticket, {
          status: 'not-ready', degraded: true, reason: '安装返回 applied，但宿主清单未显示插件行已激活', application,
        }))
      }
      case 'failed':
      case 'cancelled':
      case 'overridden':
        return this.persist(recordOf(ticket, {
          status: 'not-ready', degraded: true,
          reason: result.error?.message ?? `宿主返回 ${application}`,
          application,
        }))
      default: {
        const unexpected: never = application
        return this.persist(recordOf(ticket, {
          status: 'not-ready', degraded: true, reason: `宿主返回未知 application：${String(unexpected)}`,
          application: String(unexpected),
        }))
      }
    }
  }

  async status(id: string | undefined, signal: AbortSignal): Promise<PluginMarketStatusView> {
    this.assertLive()
    signal.throwIfAborted()
    const stored = readPluginState(this.workspace())
    const ids = id ? [id] : Object.keys(stored.plugins)
    const items: PluginMarketRecord[] = []
    let degraded = false
    let reason: string | null = null
    for (const pluginId of ids) {
      const current = stored.plugins[pluginId]
      if (!current) {
        if (id) throw new PluginMarketError('未找到该插件状态', 'INVALID_ARGS')
        continue
      }
      const probed = await this.probe(current.packageName, signal)
      if (probed.reason) {
        degraded = true
        reason = probed.reason
        items.push({ ...current, status: current.status === 'ready' ? 'not-ready' : current.status, label: STATUS_LABEL[current.status === 'ready' ? 'not-ready' : current.status], degraded: true, reason: probed.reason })
        continue
      }
      if (this.assembled(current.packageName, probed.plugins) && !current.needsRestart) {
        items.push({ ...current, status: 'ready', label: STATUS_LABEL.ready, degraded: false, reason: null, assembled: true })
        continue
      }
      items.push(current)
    }
    if (!id && ids.length === 0) {
      const manager = readPluginManager(this.ctx)
      const missing = missingProbeReason(manager)
      if (missing) return { items: [], degraded: true, reason: missing }
      try {
        const plugins = typeof manager?.listPlugins === 'function' ? await manager.listPlugins() : []
        signal.throwIfAborted()
        const calcRow = plugins.find(row => pluginRowActive([row], row.moduleName ?? '', CALC_PLUGIN_ID))
        if (calcRow?.moduleName && isCalcPackage(calcRow.moduleName)) {
          items.push({
            id: 'assembled/werden-calc', version: '', sha256: '', runtime: 'dsh-bundle',
            packageName: calcRow.moduleName, spec: '', tools: ['calc_eval', 'calc_convert', 'calc_date'],
            permissions: { network: 'none', subprocess: false, credentials: [] },
            status: 'ready', label: '已就绪', degraded: false, reason: null, needsRestart: false,
            assembled: true, application: 'applied', updatedAt: Date.now(),
          })
        }
      } catch (cause) {
        rethrowAbort(cause, signal)
        return { items: [], degraded: true, reason: '读取宿主插件清单失败' }
      }
    }
    return { items, degraded, reason }
  }

  async settings(id: string, signal: AbortSignal): Promise<PluginMarketSettingsView> {
    this.assertLive()
    signal.throwIfAborted()
    if (!id) throw new PluginMarketError('请指定插件 id', 'INVALID_ARGS')
    const view = await this.status(id, signal)
    const current = view.items[0]
    if (!current) throw new PluginMarketError('未找到该插件状态', 'INVALID_ARGS')
    const manager = readPluginManager(this.ctx)
    const lifecycle = hostLifecycleMethods(manager)
    const notes = [
      '第一期不提供卸载按钮。',
      lifecycle.removeBundle || lifecycle.setBundleEnabled || lifecycle.setPluginEnabled
        ? '宿主提供公开的卸载与停用方法：removeBundle、setBundleEnabled、setPluginEnabled。'
        : '当前未能检测到宿主卸载或停用方法。',
    ]
    if (isCalcPackage(current.packageName)) {
      notes.push('calc 参数说明：calc_eval 计算表达式，calc_convert 换算单位，calc_date 处理日期。第一期不写密钥。')
      if (!current.assembled) notes.push(CALC_HOST_INSTALL_REASON)
    }
    return {
      ...current,
      host: {
        pluginManager: !!manager,
        inspect: typeof manager?.inspect === 'function',
        installBundle: typeof manager?.installBundle === 'function',
        listBundles: typeof manager?.listBundles === 'function',
        listPlugins: typeof manager?.listPlugins === 'function',
        ...lifecycle,
      },
      uninstallAvailable: lifecycle.removeBundle || lifecycle.setBundleEnabled || lifecycle.setPluginEnabled,
      notes,
    }
  }
}
