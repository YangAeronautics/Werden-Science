import { Context, FiberState } from '@deepseek-ai/cordis'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as pluginMod from '../src/index.ts'
import type { PluginInstallTicket, PluginMarketService } from '../src/index.ts'

const roots: Array<{ ctx: Context; root: string }> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const item of roots.splice(0)) {
    await item.ctx.fiber.dispose()
    rmSync(item.root, { recursive: true, force: true })
  }
})

const labTicket: PluginInstallTicket = {
  id: 'community/lab/calc',
  version: '1.0.0',
  sha256: 'a'.repeat(64),
  runtime: 'dsh-bundle',
  packageName: '@lab/calc',
  spec: '@lab/calc@1.0.0',
  tools: ['calc_eval', 'calc_convert', 'calc_date'],
  permissions: { network: 'none', subprocess: false, credentials: [] },
}
const werdenCalcTicket: PluginInstallTicket = {
  ...labTicket,
  packageName: '@werden-science/dsh-calc',
  spec: '@werden-science/dsh-calc@0.2.0',
}

type Host = {
  inspect: ReturnType<typeof vi.fn>
  installBundle: ReturnType<typeof vi.fn>
  listBundles: ReturnType<typeof vi.fn>
  listPlugins: ReturnType<typeof vi.fn>
  removeBundle: ReturnType<typeof vi.fn>
  setBundleEnabled: ReturnType<typeof vi.fn>
  setPluginEnabled: ReturnType<typeof vi.fn>
}

function host(overrides: Partial<Host> = {}): Host {
  return {
    inspect: vi.fn(async () => ({ accepted: true, kind: 'registry', bundle: true })),
    installBundle: vi.fn(async () => ({ application: 'applied', changed: true })),
    listBundles: vi.fn(async () => []),
    listPlugins: vi.fn(async () => []),
    removeBundle: vi.fn(async () => ({ application: 'applied' })),
    setBundleEnabled: vi.fn(async () => ({ application: 'applied' })),
    setPluginEnabled: vi.fn(async () => ({ application: 'applied' })),
    ...overrides,
  }
}

async function mount(manager?: Host) {
  const ctx = new Context()
  const root = mkdtempSync(join(tmpdir(), 'ws-plugin-market-'))
  roots.push({ ctx, root })
  await ctx.plugin(workspace, { dataRoot: root }).await()
  if (manager) ctx.provide('pluginManager', manager)
  const fiber = ctx.plugin(pluginMod)
  await fiber.await()
  expect(fiber.state).toBe(FiberState.ACTIVE)
  return { ctx, root, fiber, market: ctx.werdenPluginMarket as PluginMarketService, ws: ctx.werdenWorkspace }
}

describe('@werden-science/dsh-plugin-market', () => {
  it('validates Config defaults and mounts with workspace', async () => {
    expect('default' in pluginMod).toBe(false)
    expect(pluginMod.Config({})).toEqual({ enabled: true })
    const { fiber } = await mount()
    await fiber.dispose()
    expect(fiber.state).toBe(FiberState.DISPOSED)
  })

  it('short-circuits already assembled werden-calc to ready without calling installBundle', async () => {
    const manager = host({
      listPlugins: vi.fn(async () => [{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'ready', label: '已就绪', assembled: true, degraded: false })
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('installs a pinned bundle and reports ready only after applied plus active probes', async () => {
    const manager = host()
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const { market, ws } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(manager.installBundle).toHaveBeenCalledWith('@lab/calc@1.0.0', { saveExact: true })
    expect(result).toMatchObject({ status: 'ready', label: '已就绪', application: 'applied', degraded: false })
    const saved = JSON.parse(readFileSync(join(ws.pathFor('pluginsRoot'), 'state.json'), 'utf8')) as { plugins: Record<string, { status: string }> }
    expect(saved.plugins[labTicket.id]?.status).toBe('ready')
  })

  it('maps restart-required to configuring and does not report ready', async () => {
    const manager = host({
      installBundle: vi.fn(async () => ({ application: 'restart-required', restartReason: 'no-hmr', changed: true })),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'configuring', label: '配置中', needsRestart: true, application: 'restart-required' })
    expect(result.status).not.toBe('ready')
  })

  it('degrades when the host pluginManager service is missing', async () => {
    const { market } = await mount()
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', label: '未就绪', degraded: true })
    expect(result.reason).toMatch(/pluginManager/)
  })

  it('marks standalone calc not-ready because no evidenced install spec exists', async () => {
    const manager = host()
    const { market } = await mount(manager)
    const result = await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', label: '未就绪', degraded: true })
    expect(result.reason).toMatch(/calc/)
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('refuses relative install specs and does not call installBundle', async () => {
    const manager = host()
    const { market } = await mount(manager)
    const result = await market.confirmInstall({ ...labTicket, spec: './probe-bundle' }, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', degraded: true })
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('does not treat installBundle as an updater when the package is already installed', async () => {
    const manager = host({
      listBundles: vi.fn(async () => [{ name: '@lab/calc', installed: true, enabled: true }]),
      listPlugins: vi.fn(async () => [{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result.status).toBe('ready')
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('records host uninstall methods without claiming they are missing', async () => {
    const manager = host({
      listPlugins: vi.fn(async () => [{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    const settings = await market.settings(werdenCalcTicket.id, new AbortController().signal)
    expect(settings.uninstallAvailable).toBe(true)
    expect(settings.host.removeBundle).toBe(true)
    expect(settings.notes.join('')).toMatch(/removeBundle/)
    expect(settings.notes.join('')).not.toMatch(/宿主缺少/)
  })

  it('propagates AbortError and leaves no state writes, timers, or service after dispose', async () => {
    const manager = host({
      installBundle: vi.fn(async (_spec: string, _options: unknown, signal?: AbortSignal) => {
        signal?.throwIfAborted()
        throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      }),
    })
    const { ctx, fiber, market, ws } = await mount(manager)
    const abort = new AbortController()
    abort.abort()
    await expect(market.confirmInstall(labTicket, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const stateFile = join(ws.pathFor('pluginsRoot'), 'state.json')
    const before = existsSync(stateFile) ? statSync(stateFile).mtimeMs : 0
    await fiber.dispose()
    expect(ctx.get('werdenPluginMarket')).toBeUndefined()
    await expect(market.confirmInstall(labTicket, new AbortController().signal)).rejects.toMatchObject({ code: 'PLUGIN_MARKET_DISPOSED' })
    const after = existsSync(stateFile) ? statSync(stateFile).mtimeMs : 0
    expect(after).toBe(before)
  })
})
