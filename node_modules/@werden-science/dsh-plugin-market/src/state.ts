import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { PluginMarketError } from './errors.ts'
import type { PluginMarketRecord, PluginMarketStateFile } from './types.ts'

const STATE_FILE = 'state.json'

export function pluginsRoot(ws: WerdenWorkspaceService): string {
  return ws.pathFor('pluginsRoot')
}

export function statePath(ws: WerdenWorkspaceService): string {
  return join(pluginsRoot(ws), STATE_FILE)
}

function emptyState(): PluginMarketStateFile {
  return { schemaVersion: 1, plugins: {} }
}

export function readPluginState(ws: WerdenWorkspaceService): PluginMarketStateFile {
  try {
    const raw = JSON.parse(readFileSync(statePath(ws), 'utf8')) as PluginMarketStateFile
    if (raw?.schemaVersion !== 1 || !raw.plugins || typeof raw.plugins !== 'object' || Array.isArray(raw.plugins)) {
      throw new PluginMarketError('插件市场状态文件无效', 'PLUGIN_STATE_INVALID')
    }
    return raw
  } catch (cause) {
    if (cause instanceof PluginMarketError) throw cause
    if (cause && typeof cause === 'object' && 'code' in cause && (cause as { code?: string }).code === 'ENOENT') return emptyState()
    throw new PluginMarketError('无法读取插件市场状态', 'PLUGIN_STATE_INVALID', { cause })
  }
}

export function writePluginRecord(ws: WerdenWorkspaceService, record: PluginMarketRecord, disposed: () => boolean): void {
  if (disposed()) throw new PluginMarketError('插件市场已卸载', 'PLUGIN_MARKET_DISPOSED')
  const root = pluginsRoot(ws)
  mkdirSync(root, { recursive: true })
  const current = readPluginState(ws)
  const next: PluginMarketStateFile = { schemaVersion: 1, plugins: { ...current.plugins, [record.id]: record } }
  const target = statePath(ws)
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  if (disposed()) {
    try { unlinkSync(temp) } catch (cause) {
      throw new PluginMarketError('插件市场已卸载', 'PLUGIN_MARKET_DISPOSED', { cause })
    }
    throw new PluginMarketError('插件市场已卸载', 'PLUGIN_MARKET_DISPOSED')
  }
  renameSync(temp, target)
}
